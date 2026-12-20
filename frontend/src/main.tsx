import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { installPullToRefresh } from './pullToRefresh';
import './index.css';

installPullToRefresh({
  confirmRefresh: () => window.location.pathname === '/'
    || window.confirm('Reload MyVocab? Unsaved changes or an in-progress session may be lost.'),
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
