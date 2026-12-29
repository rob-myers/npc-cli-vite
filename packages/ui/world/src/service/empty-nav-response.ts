export const emptyTiledNavmeshResponse: WW.TiledNavMeshResponse = {
  type: "tiled-navmesh-response",
  gmsHash: 0,
  navMesh: {
    origin: [-1.5049999952316284, -0.004999999888241291, -1.5049999952316284],
    tileWidth: 1.5,
    tileHeight: 1.5,
    links: [],
    nodes: [],
    tiles: {},
    tilePositionToTileId: {},
    tileColumnToTileIds: {},
    offMeshConnections: {},
    offMeshConnectionAttachments: {},
    tilePositionToSequenceCounter: {},
    offMeshConnectionSequenceCounter: 0,
    nodeIndexPool: {
      free: [],
      counter: 0,
    },
    tileIndexPool: {
      free: [],
      counter: 0,
    },
    offMeshConnectionIndexPool: {
      free: [],
      counter: 0,
    },
    linkIndexPool: {
      free: [],
      counter: 0,
    },
  },
  intermediates: {
    buildContext: {
      logs: [],
      times: [],
      _startTimes: {},
    },
    input: {
      positions: [
        -0.05000000074505806, 1.1102230411687688e-17, -0.05000000074505806, -0.05000000074505806,
        -1.1102230411687688e-17, 0.05000000074505806, 0.05000000074505806, 1.1102230411687688e-17, -0.05000000074505806,
        0.05000000074505806, -1.1102230411687688e-17, 0.05000000074505806, -1.4950000047683716, 0.004999999888241291,
        -1.4950000047683716, -1.4950000047683716, -0.004999999888241291, -1.4950000047683716, -1.4950000047683716,
        0.004999999888241291, -1.5049999952316284, -1.4950000047683716, -0.004999999888241291, -1.5049999952316284,
        -1.5049999952316284, 0.004999999888241291, -1.5049999952316284, -1.5049999952316284, -0.004999999888241291,
        -1.5049999952316284, -1.5049999952316284, 0.004999999888241291, -1.4950000047683716, -1.5049999952316284,
        -0.004999999888241291, -1.4950000047683716,
      ],
      indices: [
        0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6, 8, 9, 10, 9, 11, 10, 8, 10, 6, 10, 4, 6, 11, 9, 5, 9, 7, 5, 10, 11, 4, 11,
        5, 4, 6, 7, 8, 7, 9, 8,
      ],
    },
    inputBounds: [
      -1.5049999952316284, -0.004999999888241291, -1.5049999952316284, 0.05000000074505806, 0.004999999888241291,
      0.05000000074505806,
    ],
    chunkyTriMesh: {
      nodes: [
        {
          bounds: [
            [-1.5049999952316284, -1.5049999952316284],
            [0.05000000074505806, 0.05000000074505806],
          ],
          index: 0,
          count: 14,
        },
      ],
      triangles: [
        0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6, 8, 9, 10, 9, 11, 10, 8, 10, 6, 10, 4, 6, 11, 9, 5, 9, 7, 5, 10, 11, 4, 11,
        5, 4, 6, 7, 8, 7, 9, 8,
      ],
      maxTrisPerChunk: 14,
    },
    triAreaIds: [],
    heightfield: [],
    compactHeightfield: [],
    contourSet: [],
    polyMesh: [],
    polyMeshDetail: [],
  },
  toNavTris: [],
  smallIslands: [],
  doableSides: {},
};
