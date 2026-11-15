/** Raw device state merged into per-frame gameplay intents (keyboard + mouse + gamepad). */
export interface Intents {
  moveX: number; // strafe right +
  moveY: number; // forward +
  lookX: number; // radians-ish (already scaled by sensitivity)
  lookY: number;
  fire: boolean;
  firePressed: boolean;
  aim: boolean;
  sprint: boolean;
  crouchPressed: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
  reloadPressed: boolean;
  interactPressed: boolean;
  interactHeld: boolean;
  /** Quick-use of a healing item this frame: 0 none, 1 bandage, 2 first aid kit, 3 med kit, 4 whichever suits the health. */
  use: number;
  /** Toggle the inventory screen. */
  invPressed: boolean;
  /** Inventory navigation without a mouse (gamepad): move the selection, use / drop the selected row, close. */
  menuUp: boolean;
  menuDown: boolean;
  menuUse: boolean;
  menuDrop: boolean;
  menuBack: boolean;
  viewPressed: boolean;
  slot: number; // 0 none, 1..3 weapon slot requested
  cycle: number; // -1 / +1 weapon cycle
  pausePressed: boolean;
  mapPressed: boolean;
  /** Vehicle */
  throttle: number;
  steer: number;
  handbrake: boolean;
  hornPressed: boolean;
}

const emptyIntents = (): Intents => ({
  moveX: 0, moveY: 0, lookX: 0, lookY: 0, fire: false, firePressed: false, aim: false, sprint: false,
  crouchPressed: false, jumpPressed: false, jumpHeld: false, reloadPressed: false, interactPressed: false, interactHeld: false,
  use: 0, invPressed: false, menuUp: false, menuDown: false, menuUse: false, menuDrop: false, menuBack: false, viewPressed: false, slot: 0, cycle: 0, pausePressed: false, mapPressed: false,
  throttle: 0, steer: 0, handbrake: false, hornPressed: false,
});

export class Input {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private buttons = [false, false, false];
  private buttonsPressed = [false, false, false];
  private wheel = 0;
  private padPrev: boolean[] = [];
  sensitivity = 0.0022;
  padSensitivity = 2.6;
  invertY = false;
  locked = false;
  usingGamepad = false;
  /** Keep Tab away from the browser (it opens the inventory during play; the menus keep normal Tab focus). */
  captureTab = false;
  /** The pointer was released on purpose (inventory): held keys stay held and nothing pauses. */
  private softUnlock = false;
  /** Scripted intents for automated playtests; merged over device input when set. */
  script: Partial<Intents> | null = null;
  /** Scripted one-frame intents (button presses); applied to the next poll only. */
  scriptOnce: Partial<Intents> | null = null;
  readonly intents: Intents = emptyIntents();
  onLockChange: ((locked: boolean) => void) | null = null;

  constructor(private canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (this.locked && ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ControlLeft', 'KeyF'].includes(e.code)) e.preventDefault();
      else if (this.captureTab && e.code === 'Tab') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.buttons.fill(false);
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Ignore the occasional huge spurious delta some browsers emit on lock.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button < 3) { this.buttons[e.button] = true; this.buttonsPressed[e.button] = true; }
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button < 3) this.buttons[e.button] = false;
    });
    document.addEventListener('wheel', (e) => {
      if (this.locked) this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) { this.buttons.fill(false); if (!this.softUnlock) this.keys.clear(); }
      else this.softUnlock = false;
      this.onLockChange?.(this.locked);
    });
  }

  requestLock() {
    if (document.pointerLockElement === this.canvas) return;
    const quiet = (p: any) => { if (p && typeof p.catch === 'function') p.catch(() => {}); };
    try {
      // raw mouse input where supported, falling back to the plain request
      const p = (this.canvas as any).requestPointerLock?.({ unadjustedMovement: true });
      if (p && typeof p.catch === 'function') p.catch(() => { try { quiet(this.canvas.requestPointerLock()); } catch { /* ignore */ } });
    } catch { /* ignore */ }
  }

  /** Release the mouse. `soft` = on purpose while play goes on (inventory): keys being held are not dropped. */
  exitLock(soft = false) {
    this.softUnlock = soft;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Build this frame's intents. Call once per rendered frame, before the fixed updates. */
  poll(dt: number): Intents {
    const i = this.intents;
    const k = this.keys, p = this.pressed;
    i.moveX = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    i.moveY = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    i.lookX = this.mouseDX * this.sensitivity;
    i.lookY = this.mouseDY * this.sensitivity * (this.invertY ? -1 : 1);
    i.fire = this.buttons[0];
    i.firePressed = this.buttonsPressed[0];
    i.aim = this.buttons[2];
    i.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    i.crouchPressed = p.has('KeyC') || p.has('ControlLeft');
    i.jumpPressed = p.has('Space');
    i.jumpHeld = k.has('Space');
    i.reloadPressed = p.has('KeyR');
    i.interactPressed = p.has('KeyE') || p.has('KeyF');
    i.interactHeld = k.has('KeyE') || k.has('KeyF');
    i.use = p.has('Digit3') ? 1 : p.has('Digit4') ? 2 : p.has('Digit5') ? 3 : p.has('KeyQ') || p.has('KeyH') ? 4 : 0;
    i.invPressed = p.has('Tab') || p.has('KeyI');
    i.menuUp = i.menuDown = i.menuUse = i.menuDrop = false;
    i.menuBack = p.has('Escape'); // with the inventory up the mouse is already free, so Esc reaches the page and closes it
    i.viewPressed = p.has('KeyV');
    i.slot = p.has('Digit1') ? 1 : p.has('Digit2') ? 2 : 0;
    i.cycle = this.wheel;
    i.pausePressed = p.has('Escape') || p.has('KeyP');
    i.mapPressed = p.has('KeyM');
    i.throttle = i.moveY;
    i.steer = i.moveX;
    i.handbrake = k.has('Space');
    i.hornPressed = p.has('KeyG');

    this.pollGamepad(i, dt);

    if (this.script) Object.assign(i, this.script);
    if (this.scriptOnce) { Object.assign(i, this.scriptOnce); this.scriptOnce = null; }

    this.mouseDX = this.mouseDY = 0;
    this.wheel = 0;
    this.pressed.clear();
    this.buttonsPressed.fill(false);
    return i;
  }

  private pollGamepad(i: Intents, dt: number) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const g of pads) if (g && g.connected && g.mapping === 'standard') { pad = g; break; }
    if (!pad) return;
    const dz = (v: number, d = 0.16) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
    const lx = dz(pad.axes[0]), ly = dz(pad.axes[1]), rx = dz(pad.axes[2]), ry = dz(pad.axes[3]);
    const b = (n: number) => !!pad!.buttons[n]?.pressed;
    const v = (n: number) => pad!.buttons[n]?.value ?? 0;
    const edge = (n: number) => b(n) && !this.padPrev[n];
    const active = lx || ly || rx || ry || pad.buttons.some((x) => x.pressed);
    if (active) this.usingGamepad = true;
    else if (i.moveX || i.moveY || i.lookX || i.lookY) this.usingGamepad = false;
    if (lx || ly) { i.moveX = lx; i.moveY = -ly; }
    // Response curve for fine aim; slower while aiming.
    const aimScale = v(6) > 0.3 ? 0.45 : 1;
    const curve = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 1.8);
    i.lookX += curve(rx) * this.padSensitivity * aimScale * dt;
    i.lookY += curve(ry) * this.padSensitivity * 0.75 * aimScale * dt * (this.invertY ? -1 : 1);
    if (v(7) > 0.25) i.fire = true;
    if (v(7) > 0.25 && !(this.padPrev[107])) i.firePressed = true;
    this.padPrev[107] = v(7) > 0.25;
    if (v(6) > 0.3) i.aim = true;
    if (b(10)) i.sprint = true; // L3
    if (edge(1)) i.crouchPressed = true; // B / circle
    if (edge(0)) i.jumpPressed = true; // A / cross
    if (b(0)) { i.jumpHeld = true; i.handbrake = true; }
    if (edge(2)) { i.reloadPressed = true; i.interactPressed = true; } // X / square
    if (b(2)) i.interactHeld = true;
    // d-pad: left bandage, right first aid kit, down med kit (the three slots of the HUD bar); up is the map / horn
    if (edge(14)) i.use = 1;
    if (edge(15)) i.use = 2;
    if (edge(13)) i.use = 3;
    if (edge(8)) i.invPressed = true; // view / back
    // inventory navigation (only read while the inventory is open)
    if (edge(12)) i.menuUp = true;
    if (edge(13)) i.menuDown = true;
    if (edge(0)) i.menuUse = true;
    if (edge(2)) i.menuDrop = true;
    if (edge(1)) i.menuBack = true;
    if (edge(11)) i.viewPressed = true; // R3
    if (edge(3) || edge(5)) i.cycle = 1; // Y / RB
    if (edge(4)) i.cycle = -1; // LB
    if (edge(9)) i.pausePressed = true; // start
    if (edge(12)) { i.mapPressed = true; i.hornPressed = true; } // d-pad up: map on foot, horn in the Toyota
    // Vehicle: triggers accelerate / brake.
    const drive = v(7) - v(6);
    if (Math.abs(drive) > 0.05) i.throttle = drive;
    if (lx) i.steer = lx;
    for (let n = 0; n < pad.buttons.length; n++) this.padPrev[n] = b(n);
  }

  rumble(strength: number, ms: number) {
    if (!this.usingGamepad) return;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const g of pads) {
      const act = (g as any)?.vibrationActuator;
      if (act?.playEffect) act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 }).catch(() => {});
    }
  }
}
