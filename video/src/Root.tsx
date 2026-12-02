import React from 'react';
import { Composition, continueRender, delayRender, staticFile } from 'remotion';
import { ProductFilm, TOTAL } from './ProductFilm';

// Fonts must be ready before the first frame, or frame 0 renders in a fallback face.
const wait = delayRender('fonts');
Promise.all([
  new FontFace('Figtree', `url(${staticFile('fonts/figtree.woff2')})`, { weight: '300 900' }).load(),
  new FontFace('Instrument Serif', `url(${staticFile('fonts/instrument-serif.woff2')})`).load(),
  new FontFace('Instrument Serif', `url(${staticFile('fonts/instrument-serif-italic.woff2')})`, { style: 'italic' }).load(),
]).then((faces) => { faces.forEach((f) => document.fonts.add(f)); continueRender(wait); }, () => continueRender(wait));

export const Root: React.FC = () => (
  <>
    <Composition id="ProductFilm" component={ProductFilm} width={1920} height={1080} fps={60} durationInFrames={Math.round(TOTAL * 60)} />
    <Composition id="ProductFilmAnimatic" component={ProductFilm} width={1920} height={1080} fps={30} durationInFrames={Math.round(TOTAL * 30)} />
  </>
);
