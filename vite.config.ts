import { defineConfig } from 'vite';

// Relative paths in the built game, so it runs from any folder: a web server's subdirectory, or
// the inside of a desktop or phone wrapper.
export default defineConfig({ base: './' });
