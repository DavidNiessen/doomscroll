/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      1,
      'always',
      [
        'app',
        'ui',
        'core',
        'net',
        'providers',
        'media',
        'webbridge',
        'web',
        'docs',
        'ci',
        'deps',
        'release',
        'tiktok',
        'instagram',
        'youtube',
        'android',
        'ios',
      ],
    ],
    'body-max-line-length': [1, 'always', 100],
  },
};
