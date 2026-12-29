import 'pixi.js/unsafe-eval';
import { render } from '@solidjs/web';
import { App } from './App';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element missing');
}

render(() => <App />, root);
