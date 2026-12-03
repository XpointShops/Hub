import type { StorybookConfig } from '@storybook/react-vite';
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.tsx'], framework: '@storybook/react-vite',
  addons: ['@storybook/addon-a11y'], core: { disableTelemetry: true },
  typescript: { reactDocgen: false },
};
export default config;
