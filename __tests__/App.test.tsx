/**
 * Smoke test: the app tree (navigator + Home) renders with native modules mocked.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

jest.useFakeTimers();

test('renders Home', async () => {
  let tree: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const texts = tree!.root.findAll(n => typeof n.type === 'string' && n.props.children === 'Choose video');
  expect(texts.length).toBeGreaterThan(0);
});
