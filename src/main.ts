import '@fontsource-variable/golos-text/index.css';
import '@fontsource-variable/roboto-condensed/index.css';
import './style.css';
import { App } from './ui/app';

const app = new App(document.getElementById('app')!);
app.start();
// Lets the browser console drive the simulator while developing.
if (import.meta.env.DEV) Object.assign(window, { app });
