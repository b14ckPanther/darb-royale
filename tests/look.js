// Helper evaluated in-page by shot.mjs: window.look(px,pz, camDx,camDy,camDz) places player and a fixed inspection camera.
(function(){
  const g = window.__DARB__.game;
  window.look = (px, pz, dx, dy, dz, yaw = Math.PI, ty = 1.0) => {
    g.spawnPlayerAt(px, 0.3, pz, yaw);
    g.cam.override = (cam) => { const p = g.player.renderPos; cam.position.set(p.x + dx, p.y + dy, p.z + dz); cam.lookAt(p.x, p.y + ty, p.z); };
  };
  window.free = (x, y, z, tx, ty, tz) => { g.cam.override = (cam) => { cam.position.set(x, y, z); cam.lookAt(tx, ty, tz); }; };
  window.unlook = () => { g.cam.override = null; };
})();
