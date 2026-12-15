import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import type {Page} from 'playwright';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

export async function servePortal(root: string) {
  const server = createServer(async (request, response) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(request.url!, 'http://x').pathname);
    } catch {
      return response.writeHead(400).end();
    }
    const file = path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
    if (!file.startsWith(root + path.sep)) return response.writeHead(403).end();
    try {
      const body = await readFile(file);
      response.writeHead(200, {'content-type': types[path.extname(file)] ?? 'application/octet-stream'});
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
  return {server, origin};
}

const order = ['portal', 'suitor', 'draw', 'copilot', 'train', 'import', 'tm', 'build'];
export async function next(page: Page, from: string) {
  await page.click(`#step-${from} [data-next]`);
  await page.waitForSelector(`#step-${order[order.indexOf(from) + 1]}:not([hidden])`);
}

export async function makeImage(page: Page, mime: string) {
  const base64: string = await page.evaluate(async (type: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 400;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#00ff00';
    context.fillRect(0, 0, 300, 400);
    context.fillStyle = '#7a3b1d';
    context.fillRect(110, 60, 80, 300);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), type));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, mime);
  return Buffer.from(base64, 'base64');
}

// The two-class fixture from App #1395 always returns kime for the fake camera.
// Exercise the real PoseNet and Teachable Machine runtime without uploading data.
const features = 14739;
const weights = new Float32Array(features * 2 + 2);
weights[features * 2 + 1] = 20;
export const modelWeights = Buffer.from(weights.buffer);
export const modelJson = {
  modelTopology: {
    class_name: 'Sequential',
    config: {
      name: 'sequential_1',
      layers: [{
        class_name: 'Dense',
        config: {
          name: 'dense_1', units: 2, activation: 'softmax', use_bias: true, trainable: true,
          batch_input_shape: [null, features], dtype: 'float32',
          kernel_initializer: {class_name: 'Zeros', config: {}}, bias_initializer: {class_name: 'Zeros', config: {}},
        },
      }],
    },
    keras_version: 'tfjs-layers 1.3.1',
    backend: 'tensor_flow.js',
  },
  format: 'layers-model',
  weightsManifest: [{
    paths: ['weights.bin'],
    weights: [
      {name: 'dense_1/kernel', shape: [features, 2], dtype: 'float32'},
      {name: 'dense_1/bias', shape: [2], dtype: 'float32'},
    ],
  }],
};
export const modelMetadata = {
  tfjsVersion: '1.3.1', tmVersion: '0.8.6', packageVersion: '0.8.6', packageName: '@teachablemachine/pose',
  modelName: 'ws40', labels: ['stand', 'kime'],
  modelSettings: {posenet: {architecture: 'MobileNetV1', outputStride: 16, inputResolution: 257, multiplier: 0.75}},
};
