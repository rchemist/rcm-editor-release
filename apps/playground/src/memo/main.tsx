import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../../src/styles/tokens.css';
import '../../../../src/styles/content.css';
import '../../../../src/styles/editor.css';
import '../../../../src/styles/upload.css';
import '../../../../src/styles/linkCard.css';
import '../../../../src/styles/memo.css';
import { MemoApp } from './MemoApp';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <MemoApp />
    </StrictMode>,
  );
}
