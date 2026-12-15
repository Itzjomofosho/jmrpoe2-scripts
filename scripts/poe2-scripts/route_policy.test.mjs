import assert from 'node:assert/strict';
import {
  destinationKey,
  distanceToRemainingPath,
  isPointOnCommittedRoute,
  nativePathBlocksCoarseFallback,
} from './route_policy.js';

assert.equal(destinationKey('Boss Route', 48, 72), 'boss route:2:3');
assert.equal(destinationKey('boss-route', 49, 71), 'boss-route:2:3');
assert.equal(destinationKey('nav-route', NaN, 10), 'nav-route:unknown');
assert.equal(destinationKey('boss-route', 1000, 500), destinationKey('boss-route', 1010, 508));
assert.notEqual(destinationKey('boss-route', 1000, 500), destinationKey('boss-route', 1200, 500));

const path = [
  { x: 50, y: 0 },
  { x: 100, y: 0 },
  { x: 150, y: 0 },
];
assert.equal(distanceToRemainingPath(75, 20, path, 0, 0, 0), 20);
assert.ok(distanceToRemainingPath(25, 0, path, 2, 100, 0) >= 75);
assert.equal(distanceToRemainingPath(0, 0, null, 0, 0, 0), Infinity);

assert.equal(
  isPointOnCommittedRoute({
    pointX: 90,
    pointY: 25,
    playerX: 0,
    playerY: 0,
    targetX: 150,
    targetY: 0,
    path,
    maxDetour: 30,
  }),
  true
);
assert.equal(
  isPointOnCommittedRoute({
    pointX: 90,
    pointY: 60,
    playerX: 0,
    playerY: 0,
    targetX: 150,
    targetY: 0,
    path,
    maxDetour: 30,
  }),
  false
);
assert.equal(
  isPointOnCommittedRoute({
    pointX: -80,
    pointY: 0,
    playerX: 0,
    playerY: 0,
    targetX: 150,
    targetY: 0,
    path: null,
    maxDetour: 30,
  }),
  false
);
assert.equal(
  isPointOnCommittedRoute({
    pointX: 400,
    pointY: 0,
    playerX: 0,
    playerY: 0,
    targetX: 500,
    targetY: 0,
    path,
    maxPointDistance: 220,
  }),
  false
);

assert.equal(
  nativePathBlocksCoarseFallback({
    path: [{ x: 1492, y: 788 }],
    fromX: 1490,
    fromY: 790,
    targetX: 1470,
    targetY: 896,
  }),
  true
);
assert.equal(
  nativePathBlocksCoarseFallback({
    path: [
      { x: 1514, y: 762 },
      { x: 1492, y: 788 },
    ],
    fromX: 1514,
    fromY: 762,
    targetX: 1470,
    targetY: 896,
  }),
  false
);
assert.equal(
  nativePathBlocksCoarseFallback({
    path: [
      { x: 1490, y: 790 },
      { x: 1470, y: 896 },
    ],
    fromX: 1490,
    fromY: 790,
    targetX: 1470,
    targetY: 896,
  }),
  false
);
assert.equal(
  nativePathBlocksCoarseFallback({
    path: [],
    fromX: 0,
    fromY: 0,
    targetX: 500,
    targetY: 0,
  }),
  false
);

console.log('route_policy tests passed');
