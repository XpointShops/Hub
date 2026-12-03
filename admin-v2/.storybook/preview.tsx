import type { Preview } from '@storybook/react-vite';
import '../src/styles.css';
import '../src/workspace.css';
const preview: Preview = {
  parameters: { layout: 'padded', a11y: { test: 'error' }, controls: { expanded: true } },
  decorators: [Story => <main dir="rtl" lang="fa" className="panel" style={{ maxWidth: 1100, margin: 'auto' }}><Story /></main>],
};
export default preview;
