/** Start of the page: reads the theme before the first paint and mounts App. */
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { WholePage } from './components/GlassUI';
import { applyPlatformAttributes } from './platform';
import './styles/tokens.css';
import './styles/font.css';
import './index.css';
import './styles/root.css';
import './styles/shared.css';
import './styles/home.css';
import './styles/media.css';
import './styles/media-stage.css';
import './styles/player.css';
import './styles/files.css';
import './styles/pdf.css';
import './styles/tools.css';
import './styles/vault.css';
import './styles/count.css';
import './styles/documents.css';
import './styles/home-widgets.css';
import './styles/cleaner.css';
import './styles/analyzer.css';
import './styles/showcase.css';
import './styles/tool3d.css';
import './styles/pages.css';
import './styles/ai.css';
import './styles/micro.css';
import './styles/glass.css';
import './styles/shell.css';
import './styles/island.css';
import './styles/phone.css';
import './styles/classic.css';
import './styles/materials.css';
import './styles/buttons.css';
import './styles/sea.css';
import './styles/moves.css';
import './styles/access.css'; // last: what the system asks for wins

// NEX-6 r24: auto-recognize platform (site / iOS / PC) before first paint
applyPlatformAttributes();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <WholePage>
      <App />
    </WholePage>
  </React.StrictMode>
);
