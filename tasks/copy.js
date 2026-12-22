import fs from 'node:fs';
import path from 'node:path';
import sake from '../lib/sake.js'
import gulp from 'gulp'
import replace from 'gulp-replace'
import rename from 'gulp-rename'
import gulpFilter from 'gulp-filter'

/**
 * Whether copy:build matches dot files and directories. While this is false, nothing under a dot
 * directory can reach the build, so buildSourceGlobs() also keeps the walk out of top-level dot
 * entries. That stops a dangling symlink there (e.g. `.agents/skills/*` or `.claude/skills`
 * pointing into an uninitialized git submodule) from aborting the build: glob-stream calls
 * fs.realpath on every symlink it walks past and throws ENOENT before any negation can apply.
 *
 * If you set this to true to ship dot files, that crash returns and needs a different fix.
 *
 * The dot-entry prune applies only at the top level. A dangling symlink at any other level
 * still fails the build with an ENOENT error. Examples: a non-dot symlink into the submodule
 * (`skills -> .agents/skills`), or a broken link under vendor/. This behavior is intentional.
 * A failed build is better than a zip file with missing files.
 */
const MATCH_DOT_FILES = false

// Dirent.isDirectory() reports false for a symlink to a directory. A false result here would
// drop the directory's contents. throwIfNoEntry covers only the ENOENT error. A symlink loop
// (ELOOP) or a blocked target (EACCES) still throws here and stops the build.
const isDirectory = (src, entry) => entry.isDirectory() ||
  (entry.isSymbolicLink() && fs.statSync(`${src}/${entry.name}`, { throwIfNoEntry: false })?.isDirectory() === true)

// Seed the copy:build walk with each top-level source entry. See MATCH_DOT_FILES.
const buildSourceGlobs = (src) => {
  if (! fs.existsSync(src)) {
    return [`${src}/**/*`]
  }

  return fs.readdirSync(src, { withFileTypes: true })
    .filter((entry) => MATCH_DOT_FILES || ! entry.name.startsWith('.'))
    .map((entry) => isDirectory(src, entry) ? `${src}/${entry.name}/**/*` : `${src}/${entry.name}`)
}

/**
 * Builds the list of gulp.src glob patterns (including exclusions) used by
 * copyBuildTask, based on the current sake config. Extracted so the
 * (fairly involved) path-construction logic can be tested directly,
 * independent of actually running the copy itself.
 */
const buildCopyBuildPaths = () => {
  let paths = [
    ...buildSourceGlobs(sake.config.paths.src),

    // skip the directory we're building everything into!
    `!${sake.config.paths.build}{,/**}`,

    // skip .map files
    `!${sake.config.paths.src}/${sake.config.paths.js}/**/*.map`,
    `!${sake.config.paths.src}/${sake.config.paths.css}/**/*.map`,

    // skip coffee and unminified js files
    `!${sake.config.paths.src}/${sake.config.paths.js}/**/*.coffee`,
    `!${sake.config.paths.src}/${sake.config.paths.js}/**/*(!.min).js`,
    `!${sake.config.paths.src}/${sake.config.paths.js}/blocks/src{,/**}`,

    // skip scss and unminified css files
    `!${sake.config.paths.src}/${sake.config.paths.css}/**/*.scss`,
    `!${sake.config.paths.src}/${sake.config.paths.css}/**/*(!.min).css`,

    // skip test files
    `!${sake.config.paths.src}/**/tests{,/**}`,
    `!${sake.config.paths.src}/**/.travis.yml`,
    `!${sake.config.paths.src}/**/phpunit.xml`,
    `!${sake.config.paths.src}/**/phpunit.travis.xml`,
    `!${sake.config.paths.src}/**/docker-compose*.yml`,
    `!${sake.config.paths.src}/**/wp-bootstrap.sh`,
    `!${sake.config.paths.src}/phpcs.xml`,

    // skip composer and npm files
    `!${sake.config.paths.src}/**/composer.json`,
    `!${sake.config.paths.src}/**/composer.lock`,
    `!${sake.config.paths.src}/**/options.json`,
    `!${sake.config.paths.src}/**/package.json`,
    `!${sake.config.paths.src}/**/package-lock.json`,
    `!${sake.config.paths.src}/**/node_modules{,/**}`,
    `!${sake.config.paths.src}/**/grunt{,/**}`,

    // skip misc files
    `!${sake.config.paths.src}/**/modman`,
    `!${sake.config.paths.src}/**/Gruntfile.js`,
    `!${sake.config.paths.src}/**/sake.options.json`,
    `!${sake.config.paths.src}/**/codeception*.*`,
    `!${sake.config.paths.src}/**/*.zip`,
    `!${sake.config.paths.src}/**/*.iml`, // IDE configuration
    `!${sake.config.paths.src}/**/test.sh`,
    `!${sake.config.paths.src}/**/readme.md`,
    `!${sake.config.paths.src}/**/README.md`,
    `!${sake.config.paths.src}/**/README`, // extensionless README symlinks (e.g. singpolyma/openpgp-php)
    `!${sake.config.paths.src}/**/.{*}`, // any file starting with a dot
    `!${sake.config.paths.src}/**/phpstan.neon`,

    // skip tartufo files
    `!${sake.config.paths.src}/**/tool.tartufo`,
    `!${sake.config.paths.src}/**/tartufo.toml`,
    `!${sake.config.paths.src}/**/exclude-patterns.txt`,

    // skip codeowners files
    `!${sake.config.paths.src}/**/CODEOWNERS`,
    `!${sake.config.paths.src}/**/codeowners`,

    // skip whitesource files
    `!${sake.config.paths.src}/**/.whitesource`,

    // skip manifest.xml
    `!${sake.config.paths.src}/**/manifest.xml`,

    // skip build config files
    `!${sake.config.paths.src}/**/sake.config.js`,
    `!${sake.config.paths.src}/**/postcss.config.js`,

    // skip AI files
    `!${sake.config.paths.src}/**/AGENTS.md`,
    `!${sake.config.paths.src}/**/CLAUDE.md`,
    `!${sake.config.paths.src}/**/.agents{,/**}`,
  ]

  if (sake.config.framework) {
    // skip common framework files
    paths = paths.concat([
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/*`,
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/grunt{,/**}`,
      `${sake.config.paths.src}/${sake.config.paths.framework.base}/license.txt`
    ])

    if (sake.config.framework === 'v5') {
      // skip sample loader file
      paths.push(`!${sake.config.paths.src}/${sake.config.paths.framework.base}/woocommerce/woocommerce-framework-plugin-loader-sample.php`)
    }

    paths = paths.concat([
      // skip framework .map files
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.general.js}/**/*.map`,
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.gateway.js}/**/*.map`,
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.general.css}/**/*.map`,
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.gateway.css}/**/*.map`,

      // skip framework coffee files
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.general.js}/**/*.coffee`,
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.gateway.js}/**/*.coffee`,

      // skip framework scss files
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.general.css}/**/*.scss`,
      `!${sake.config.paths.src}/${sake.config.paths.framework.base}/${sake.config.paths.framework.gateway.css}/**/*.scss`
    ])
  }

  paths = paths.concat([
    // skip misc jilt promotions files
    `!${sake.config.paths.vendor}/skyverge/wc-jilt-promotions/gulpfile.js`,
    `!${sake.config.paths.vendor}/skyverge/wc-jilt-promotions/README.md`
  ])

  // skip copying composer dev packages
  if (sake.config.composer) {
    if (sake.config.composer['require-dev']) {
      Object.keys(sake.config.composer['require-dev']).forEach((pkg) => {
        // skip copying the dev package directory
        let packagePath = path.join(sake.config.paths.vendor, pkg)

        // if there are no other non-dev packages from the same vendor, skip the folder for the vendor itself as well
        let vendor = pkg.split('/')[0]

        if (!(sake.config.composer.require && Object.keys(sake.config.composer.require).some((pkg) => pkg.indexOf(vendor) > -1))) {
          packagePath = path.join(sake.config.paths.vendor, vendor)
        }

        paths.push(`!${packagePath}{,/**}`)
      })
    }

    // skip copying binaries
    paths.push(`!${sake.config.paths.vendor}/bin{,/**}`)

    // skip composer autoloader, unless required
    if (!sake.config.autoload) {
      paths = paths.concat([
        `!${sake.config.paths.vendor}/composer{,/**}`,
        `!${sake.config.paths.vendor}/autoload.php`
      ])
    }
  }

  // skip the WP assets dir if it's in the root
  if (sake.config.deploy.type === 'wp' && sake.config.paths.wpAssets) {
    paths.push(`!${sake.config.paths.wpAssets}{,/**}`)
  }

  // skip any custom paths
  if (Array.isArray(sake.config.paths.exclude) && sake.config.paths.exclude.length) {
    sake.config.paths.exclude.forEach((path) => {
      paths.push(`!${path}{,/**}`)
    })
  }

  return paths
}

/**
 * Copy files from source to build
 */
const copyBuildTask = (done) => {
  const filter = gulpFilter(['**/*.min.css', '**/*.min.js'], { restore: true })

  // encoding: false is required because otherwise images will become corrupted
  // @link https://github.com/gulpjs/gulp/issues/2790
  return gulp.src(buildCopyBuildPaths(), { base: sake.config.paths.src, allowEmpty: true, encoding: false, dot: MATCH_DOT_FILES })
    .pipe(filter)
    .pipe(filter.restore)
    .pipe(gulp.dest(`${sake.config.paths.build}/${sake.config.plugin.id}`))
}
copyBuildTask.displayName = 'copy:build'

/**
 * Copy plugin zip and changelog to prereleases folder
 */
const copyPrereleaseTask = (done) => {
  let filename = sake.config.deploy.type === 'wp' ? 'readme' : 'changelog'

  const filter = gulpFilter([`**/${filename}.txt`], { restore: true })

  // encoding: false is required so the zip isn't corrupted by utf-8 round-tripping
  // @link https://github.com/gulpjs/gulp/issues/2790
  return gulp.src([
    `${sake.config.paths.build}/${sake.config.plugin.id}*.zip`,
    `${sake.config.paths.build}/${sake.config.plugin.id}/${filename}.txt`
  ], { encoding: false }).pipe(filter)
    .pipe(rename({ prefix: sake.config.plugin.id + '_' }))
    .pipe(filter.restore)
    .pipe(gulp.dest(sake.getPrereleasesPath()))
}
copyPrereleaseTask.displayName = 'copy:prerelease'

/**
 * Copy files from build to WC repo folder
 */
const copyWcRepoTask = (done) => {
  return gulp.src(`${sake.config.paths.build}/${sake.config.plugin.id}/**/*`).pipe(gulp.dest(sake.getProductionRepoPath()))
}
copyWcRepoTask.displayName = 'copy:wc_repo'

/**
 * Copy files from build to WP trunk folder
 */
const copyWpTrunkTask = (done) => {
  return gulp.src(`${sake.config.paths.build}/${sake.config.plugin.id}/**/*`).pipe(gulp.dest(path.join(sake.getProductionRepoPath(), 'trunk')))
}
copyWpTrunkTask.displayName = 'copy:wp_trunk'

/**
 * Copy files from build to WP assets folder
 */
const copyWpAssetsTask = (done) => {
  // NOTE: `encoding: false` is required to copy binary assets (e.g. images) without corruption.
  // @link https://github.com/gulpjs/gulp/issues/2790
  return gulp.src(`${sake.config.paths.wpAssets}/**/*`, { encoding: false })
    .pipe(gulp.dest(path.join(sake.getProductionRepoPath(), 'assets')))
}
copyWpAssetsTask.displayName = 'copy:wp_assets'

/**
 * Copy files from WP trunk to tag
 */
const copyWpTagTask = (done) => {
  return gulp.src(path.join(sake.getProductionRepoPath(), 'trunk/**/*')).pipe(gulp.dest(path.join(sake.getProductionRepoPath(), 'tags', sake.getPluginVersion())))
}
copyWpTagTask.displayName = 'copy:wp_tag'

export {
  copyBuildTask,
  copyPrereleaseTask,
  copyWcRepoTask,
  copyWpTrunkTask,
  copyWpAssetsTask,
  copyWpTagTask,
  buildCopyBuildPaths
}
