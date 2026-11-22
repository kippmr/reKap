import React from 'react';

import Exports from '../components/exports';
import WindowHeader from '../components/window-header';

import './exports.css';

const ExportsPage = () => (
  <div className="cover-window">
    <WindowHeader title="Exports" />
    <Exports />
  </div>
);

export default ExportsPage;
