// Loopback synthetic reader only; no temporary-public-storage/remote upload.
module.exports = { ci: {
  collect: { url: ['http://127.0.0.1:5175/'], numberOfRuns: 3,
    settings: { chromeFlags: '--headless=new --disable-extensions', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'], formFactor: 'mobile' } },
  assert: { assertions: {
    'categories:performance': ['error', { minScore: 0.75 }],
    'categories:accessibility': ['error', { minScore: 0.9 }],
    'largest-contentful-paint': ['error', { maxNumericValue: 4000 }],
    'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
    'total-blocking-time': ['error', { maxNumericValue: 500 }],
  } }, upload: { target: 'filesystem', outputDir: '../.artifacts/lighthouse' },
} };
