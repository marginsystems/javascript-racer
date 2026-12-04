/* JavaScript Racer: Arcade Edition
 * Built on Jake Gordon's pseudo-3D OutRun engine (MIT License).
 * Adds full-viewport responsive rendering, arcade HUD & menu, slide-out settings,
 * procedural Web Audio SFX, collision juice & particles, touch controls, and native OWA scoring.
 */
(function () {
  "use strict";

  var DEFAULTS = {
    track: "final",
    quality: "auto",
    lanes: 3,
    roadWidth: 2000,
    cameraHeight: 1000,
    drawDistance: 300,
    fieldOfView: 100,
    fogDensity: 5,
    sfx: true,
    music: true,
    showFps: false,
  };

  var TRACK_LABELS = {
    final: "Full Course",
    hills: "Rolling Hills",
    curves: "S-Curves",
    straight: "Drag Strip",
  };

  var fps = 60;
  var step = 1 / fps;
  var width = 1024;
  var height = 576;
  var projHalfW = 400;
  var centrifugal = 0.3;
  var skySpeed = 0.001;
  var hillSpeed = 0.002;
  var treeSpeed = 0.003;
  var skyOffset = 0;
  var hillOffset = 0;
  var treeOffset = 0;
  var segments = [];
  var cars = [];

  var canvas = document.getElementById("canvas");
  var ctx = canvas.getContext("2d");
  var background = null;
  var sprites = null;
  var resolution = 1;

  var currentTrack = DEFAULTS.track;
  var currentQuality = DEFAULTS.quality;
  var roadWidth = DEFAULTS.roadWidth;
  var segmentLength = 200;
  var rumbleLength = 3;
  var trackLength = 0;
  var lanes = DEFAULTS.lanes;
  var fieldOfView = DEFAULTS.fieldOfView;
  var cameraHeight = DEFAULTS.cameraHeight;
  var cameraDepth = 1;
  var drawDistance = DEFAULTS.drawDistance;
  var fogDensity = DEFAULTS.fogDensity;

  var playerX = 0;
  var playerZ = 0;
  var position = 0;
  var speed = 0;
  var maxSpeed = segmentLength / step;
  var accel = maxSpeed / 5;
  var breaking = -maxSpeed;
  var decel = -maxSpeed / 5;
  var offRoadDecel = -maxSpeed / 2;
  var offRoadLimit = maxSpeed / 4;
  var currentLapTime = 0;
  var lastLapTime = null;
  var lapCount = 0;

  // Game mode: "menu" (live attract mode), "playing", "paused"
  var mode = "menu";
  var drawerOpen = false;
  var pausedBeforeDrawer = false;

  // Input flags
  var keyLeft = false;
  var keyRight = false;
  var keyFaster = false;
  var keySlower = false;

  // Juice & FX state
  var shakeTime = 0;
  var shakeDuration = 0.28;
  var shakeAmp = 0;
  var crashCooldown = 0;
  var hitBlinkTime = 0;
  var hitNudge = 0;
  var particles = [];
  var speedLines = [];
  var flashTimer = 0;
  var toastTimer = 0;
  var passedCarIds = new Set();

  // Audio & Music
  var audio = new window.RacerAudio();
  var musicEl = document.getElementById("music");
  var sfxEnabled = readBool("jsracer:sfx", DEFAULTS.sfx);
  var musicEnabled = readBool("jsracer:music", DEFAULTS.music);
  var showFps = readBool("jsracer:fps", DEFAULTS.showFps);
  var audioUnlocked = false;
  audio.setEnabled(sfxEnabled);

  // Optional Stats.js FPS widget
  var stats = typeof window.Stats === "function" ? new window.Stats() : null;
  if (stats) {
    var fpsWrap = document.getElementById("fps-wrap");
    if (fpsWrap) fpsWrap.appendChild(stats.domElement);
  }

  // DOM references
  var elSpeed = document.getElementById("speed_value");
  var elGear = document.getElementById("gear_value");
  var elRpmSegs = document.querySelectorAll("#rpm_leds .rpm-seg");
  var elLap = document.getElementById("current_lap_time_value");
  var elLastWrap = document.getElementById("last_lap_time");
  var elLast = document.getElementById("last_lap_time_value");
  var elFastWrap = document.getElementById("fast_lap_time");
  var elFast = document.getElementById("fast_lap_time_value");
  var elMenuBest = document.getElementById("menu-best-val");
  var elMenuTrackName = document.getElementById("menu-track-name");
  var elImpactFlash = document.getElementById("impact-flash");
  var elToast = document.getElementById("toast-banner");
  var elMenuOverlay = document.getElementById("menu-overlay");
  var elPauseOverlay = document.getElementById("pause-overlay");
  var elDrawer = document.getElementById("settings-drawer");
  var elDrawerBackdrop = document.getElementById("drawer-backdrop");
  var elFpsWrap = document.getElementById("fps-wrap");
  var elSfxBtn = document.getElementById("btn-sfx");
  var elMusicBtn = document.getElementById("btn-music");
  var elMinimap = document.getElementById("minimap");
  var mmCtx = elMinimap ? elMinimap.getContext("2d") : null;
  var elMmPct = document.getElementById("mm-pct");
  var minimapPts = [];

  var hudCache = { speed: null, gear: null, lap: null, last: null, fast: null, pct: null };

  //=========================================================================
  // STORAGE & HELPERS
  //=========================================================================

  function readStorage(key) {
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function writeStorage(key, val) {
    try {
      if (window.localStorage) window.localStorage.setItem(key, String(val));
    } catch (e) {}
  }

  function readBool(key, fallback) {
    var v = readStorage(key);
    if (v === "true") return true;
    if (v === "false") return false;
    return fallback;
  }

  function bestKey(track) {
    return "jsracer:sprint:best:" + track;
  }

  function getBestLap(track) {
    var raw = readStorage(bestKey(track));
    var n = parseFloat(raw);
    return Number.isFinite(n) && n >= 5 && n < 3600 ? n : null;
  }

  function setBestLap(track, sec) {
    writeStorage(bestKey(track), sec.toFixed(3));
  }

  function formatTime(dt) {
    if (!Number.isFinite(dt) || dt < 0) return "--.-";
    var minutes = Math.floor(dt / 60);
    var seconds = Math.floor(dt - minutes * 60);
    var tenths = Math.floor(10 * (dt - Math.floor(dt)));
    if (minutes > 0) {
      return minutes + ":" + (seconds < 10 ? "0" : "") + seconds + "." + tenths;
    }
    return seconds + "." + tenths + "s";
  }

  function setHudText(key, el, val) {
    if (!el || hudCache[key] === val) return;
    hudCache[key] = val;
    el.textContent = val;
  }

  function showToast(text, kind) {
    if (!elToast) return;
    elToast.textContent = text;
    elToast.className = "show" + (kind ? " " + kind : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      elToast.classList.remove("show");
    }, kind === "is-record" ? 3200 : 2100);
  }

  function unlockAudio() {
    if (!audioUnlocked) {
      audioUnlocked = true;
      audio.init();
      syncMusicPlayback();
    } else {
      audio.init();
    }
  }

  function syncMusicPlayback() {
    if (!musicEl) return;
    musicEl.loop = true;
    musicEl.volume = 0.14;
    musicEl.muted = !musicEnabled;
    if (musicEnabled && audioUnlocked && mode === "playing" && !drawerOpen && !document.hidden) {
      var p = musicEl.play();
      if (p && typeof p.catch === "function") p.catch(function () {});
    } else {
      try {
        musicEl.pause();
      } catch (e) {}
    }
  }

  function setDip(id, on) {
    var btn = document.getElementById(id);
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(!!on));
    btn.textContent = on ? "ON" : "OFF";
  }

  function syncAudioButtons() {
    if (elSfxBtn) {
      elSfxBtn.classList.toggle("is-off", !sfxEnabled);
      elSfxBtn.setAttribute("aria-pressed", String(sfxEnabled));
    }
    if (elMusicBtn) {
      elMusicBtn.classList.toggle("is-off", !musicEnabled);
      elMusicBtn.setAttribute("aria-pressed", String(musicEnabled));
    }
    setDip("opt-sfx", sfxEnabled);
    setDip("opt-music", musicEnabled);
    setDip("opt-fps", showFps);
    if (elFpsWrap) elFpsWrap.classList.toggle("visible", showFps);
  }

  function paintRpmLeds(rpm) {
    if (!elRpmSegs || !elRpmSegs.length) return;
    var lit = Math.round(Math.max(0, Math.min(1, rpm)) * elRpmSegs.length);
    for (var i = 0; i < elRpmSegs.length; i++) {
      var seg = elRpmSegs[i];
      if (i < lit) {
        seg.className = i < 6 ? "rpm-seg lit-g" : i < 9 ? "rpm-seg lit-y" : "rpm-seg lit-r";
      } else {
        seg.className = "rpm-seg";
      }
    }
  }

  function syncBestDisplay() {
    var best = getBestLap(currentTrack);
    var label = best !== null ? formatTime(best) : "--.-";
    setHudText("fast", elFast, label);
    if (elMenuBest) elMenuBest.textContent = best !== null ? formatTime(best) : "--.-";
    if (elMenuTrackName) elMenuTrackName.textContent = (TRACK_LABELS[currentTrack] || "Full Course").toUpperCase();
  }

  //=========================================================================
  // VIEWPORT-ADAPTIVE RESOLUTION
  //=========================================================================

  function computeCanvasSize() {
    var vw = Math.max(320, window.innerWidth || 1024);
    var vh = Math.max(240, window.innerHeight || 576);
    var aspect = Math.max(0.62, Math.min(2.35, vw / vh));

    var targetH;
    switch (currentQuality) {
      case "fine": targetH = 900; break;
      case "high": targetH = 720; break;
      case "medium": targetH = 480; break;
      case "low": targetH = 360; break;
      default:
        // Auto balances crispness and 60fps across desktop & mobile
        targetH = Math.max(420, Math.min(768, Math.round(vh * Math.min(window.devicePixelRatio || 1, 1.35))));
        break;
    }

    var targetW = Math.round(targetH * aspect);
    canvas.width = width = targetW;
    canvas.height = height = targetH;
    ctx.imageSmoothingEnabled = false;
    // Keep OutRun road & car proportions authentic on widescreen while filling the edges seamlessly.
    projHalfW = Math.min(width, height * 1.38) / 2;
    resolution = height / 480;
  }

  //=========================================================================
  // PARTICLES & COLLISION JUICE
  //=========================================================================

  function spawnCrashSparks(count, dir) {
    var cx = width / 2 + dir * (projHalfW * 0.08);
    var cy = height - 48 * resolution;
    var palette = ["#fff7bf", "#ffd166", "#ff9f1c", "#ff4d6d", "#ffffff"];
    for (var i = 0; i < count; i++) {
      var angle = -Math.PI * (0.1 + Math.random() * 0.8);
      var mag = (180 + Math.random() * 440) * resolution;
      particles.push({
        x: cx + (Math.random() - 0.5) * 60 * resolution,
        y: cy + (Math.random() - 0.5) * 24 * resolution,
        vx: Math.cos(angle) * mag + dir * 130 * resolution,
        vy: Math.sin(angle) * mag - 90 * resolution,
        size: (3 + Math.random() * 5) * resolution,
        life: 0.28 + Math.random() * 0.34,
        maxLife: 0.62,
        color: palette[Math.floor(Math.random() * palette.length)],
        gravity: 960 * resolution,
      });
    }
  }

  function spawnDust(speedPercent) {
    if (particles.length > 90) return;
    var baseY = height - 10 * resolution;
    var spread = 46 * resolution;
    for (var side = -1; side <= 1; side += 2) {
      particles.push({
        x: width / 2 + side * spread + (Math.random() - 0.5) * 14 * resolution,
        y: baseY,
        vx: (side * (40 + Math.random() * 80) - (keyLeft ? -60 : keyRight ? 60 : 0)) * resolution,
        vy: -(50 + Math.random() * 95 * speedPercent) * resolution,
        size: (4 + Math.random() * 5) * resolution,
        life: 0.22 + Math.random() * 0.2,
        maxLife: 0.42,
        color: Math.random() > 0.4 ? "#27c93f" : "#c7a355",
        gravity: 340 * resolution,
      });
    }
  }

  function triggerCrash(severity, pushDir) {
    if (crashCooldown > 0) return;
    crashCooldown = 0.34;
    shakeDuration = 0.26 + severity * 0.14;
    shakeTime = shakeDuration;
    shakeAmp = (7 + severity * 14) * resolution;
    hitBlinkTime = 0.45;
    hitNudge = (pushDir || 0) * (0.09 + severity * 0.08);
    spawnCrashSparks(Math.round(14 + severity * 14), pushDir || 0);
    audio.playCrash(severity);
    if (elImpactFlash) {
      elImpactFlash.classList.add("active");
      clearTimeout(flashTimer);
      flashTimer = setTimeout(function () {
        elImpactFlash.classList.remove("active");
      }, 130);
    }
  }

  function updateParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  function renderParticles() {
    if (!particles.length) return;
    ctx.save();
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.restore();
  }

  function renderSpeedLines(speedPercent) {
    if (speedPercent < 0.84) return;
    var alpha = ((speedPercent - 0.84) / 0.16) * 0.26;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, " + alpha.toFixed(3) + ")";
    ctx.lineWidth = Math.max(1.2, 2 * resolution);
    if (speedLines.length < 10) {
      for (var k = speedLines.length; k < 10; k++) {
        speedLines.push({
          side: k % 2 === 0 ? -1 : 1,
          y: 0.22 + Math.random() * 0.62,
          len: 0.06 + Math.random() * 0.09,
          phase: Math.random(),
        });
      }
    }
    for (var i = 0; i < speedLines.length; i++) {
      var l = speedLines[i];
      l.phase = (l.phase + 0.085) % 1;
      var xOuter = l.side < 0 ? 0 : width;
      var xInner = xOuter - l.side * width * (0.04 + l.len * l.phase);
      var yPos = height * l.y + (l.phase - 0.5) * 40 * resolution;
      ctx.beginPath();
      ctx.moveTo(xOuter, yPos);
      ctx.lineTo(xInner, yPos + 12 * resolution);
      ctx.stroke();
    }
    ctx.restore();
  }

  //=========================================================================
  // CUSTOM PROJECTION & RENDERING (WIDESCREEN FULL-BLEED)
  //=========================================================================

  function projectPoint(p, cameraX, cameraY, cameraZ) {
    p.camera.x = (p.world.x || 0) - cameraX;
    p.camera.y = (p.world.y || 0) - cameraY;
    p.camera.z = (p.world.z || 0) - cameraZ;
    p.screen.scale = cameraDepth / p.camera.z;
    p.screen.x = Math.round(width / 2 + p.screen.scale * p.camera.x * projHalfW);
    p.screen.y = Math.round(height / 2 - p.screen.scale * p.camera.y * (height / 2));
    p.screen.w = Math.round(p.screen.scale * roadWidth * projHalfW);
  }

  function drawSprite(sprite, scale, destX, destY, offsetX, offsetY, clipY) {
    var destW = sprite.w * scale * projHalfW * (SPRITES.SCALE * roadWidth);
    var destH = sprite.h * scale * projHalfW * (SPRITES.SCALE * roadWidth);
    destX = destX + destW * (offsetX || 0);
    destY = destY + destH * (offsetY || 0);
    var clipH = clipY ? Math.max(0, destY + destH - clipY) : 0;
    if (clipH < destH) {
      ctx.drawImage(
        sprites,
        sprite.x,
        sprite.y,
        sprite.w,
        sprite.h - (sprite.h * clipH) / destH,
        destX,
        destY,
        destW,
        destH - clipH,
      );
    }
  }

  function drawPlayer(speedPercent, scale, destX, destY, steer, updown) {
    var bounce = 1.5 * Math.random() * speedPercent * resolution * (Math.random() < 0.5 ? -1 : 1);
    var sprite;
    if (steer < 0) sprite = updown > 0 ? SPRITES.PLAYER_UPHILL_LEFT : SPRITES.PLAYER_LEFT;
    else if (steer > 0) sprite = updown > 0 ? SPRITES.PLAYER_UPHILL_RIGHT : SPRITES.PLAYER_RIGHT;
    else sprite = updown > 0 ? SPRITES.PLAYER_UPHILL_STRAIGHT : SPRITES.PLAYER_STRAIGHT;

    if (hitBlinkTime > 0 && Math.floor(hitBlinkTime * 24) % 2 === 0) {
      ctx.save();
      ctx.globalAlpha = 0.6;
      drawSprite(sprite, scale, destX, destY + bounce, -0.5, -1, 0);
      ctx.restore();
    } else {
      drawSprite(sprite, scale, destX, destY + bounce, -0.5, -1, 0);
    }
  }

  //=========================================================================
  // ROAD GEOMETRY (ALL 4 TRACKS BUILT-IN)
  //=========================================================================

  var ROAD = {
    LENGTH: { NONE: 0, SHORT: 25, MEDIUM: 50, LONG: 100 },
    HILL: { NONE: 0, LOW: 20, MEDIUM: 40, HIGH: 60 },
    CURVE: { NONE: 0, EASY: 2, MEDIUM: 4, HARD: 6 },
  };

  function findSegment(z) {
    return segments[Math.floor(z / segmentLength) % segments.length];
  }

  function lastY() {
    return segments.length === 0 ? 0 : segments[segments.length - 1].p2.world.y;
  }

  function addSegment(curve, y) {
    var n = segments.length;
    segments.push({
      index: n,
      p1: { world: { y: lastY(), z: n * segmentLength }, camera: {}, screen: {} },
      p2: { world: { y: y, z: (n + 1) * segmentLength }, camera: {}, screen: {} },
      curve: curve,
      sprites: [],
      cars: [],
      color: Math.floor(n / rumbleLength) % 2 ? COLORS.DARK : COLORS.LIGHT,
    });
  }

  function addSprite(n, sprite, offset) {
    if (segments[n]) segments[n].sprites.push({ source: sprite, offset: offset });
  }

  function addRoad(enter, hold, leave, curve, y) {
    var startY = lastY();
    var endY = startY + Util.toInt(y, 0) * segmentLength;
    var n;
    var total = enter + hold + leave;
    for (n = 0; n < enter; n++) addSegment(Util.easeIn(0, curve, n / enter), Util.easeInOut(startY, endY, n / total));
    for (n = 0; n < hold; n++) addSegment(curve, Util.easeInOut(startY, endY, (enter + n) / total));
    for (n = 0; n < leave; n++) addSegment(Util.easeInOut(curve, 0, n / leave), Util.easeInOut(startY, endY, (enter + hold + n) / total));
  }

  function addStraight(num) {
    num = num || ROAD.LENGTH.MEDIUM;
    addRoad(num, num, num, 0, 0);
  }
  function addHill(num, h) {
    num = num || ROAD.LENGTH.MEDIUM;
    h = h || ROAD.HILL.MEDIUM;
    addRoad(num, num, num, 0, h);
  }
  function addCurve(num, curve, h) {
    num = num || ROAD.LENGTH.MEDIUM;
    curve = curve || ROAD.CURVE.MEDIUM;
    h = h || ROAD.HILL.NONE;
    addRoad(num, num, num, curve, h);
  }
  function addLowRollingHills(num, h) {
    num = num || ROAD.LENGTH.SHORT;
    h = h || ROAD.HILL.LOW;
    addRoad(num, num, num, 0, h / 2);
    addRoad(num, num, num, 0, -h);
    addRoad(num, num, num, ROAD.CURVE.EASY, h);
    addRoad(num, num, num, 0, 0);
    addRoad(num, num, num, -ROAD.CURVE.EASY, h / 2);
    addRoad(num, num, num, 0, 0);
  }
  function addShortSCurves() {
    addRoad(35, 35, 35, -ROAD.CURVE.EASY, ROAD.HILL.NONE);
    addRoad(35, 35, 35, ROAD.CURVE.MEDIUM, ROAD.HILL.LOW);
    addRoad(35, 35, 35, -ROAD.CURVE.MEDIUM, -ROAD.HILL.LOW);
  }
  function addBumps() {
    addRoad(10, 10, 10, 0, 5);
    addRoad(10, 10, 10, 0, -2);
    addRoad(10, 10, 10, 0, -5);
    addRoad(10, 10, 10, 0, 8);
    addRoad(10, 10, 10, 0, 5);
    addRoad(10, 10, 10, 0, -7);
    addRoad(10, 10, 10, 0, 5);
    addRoad(10, 10, 10, 0, -2);
  }
  function addDownhillToEnd(num) {
    num = num || 85;
    addRoad(num, num, num, -ROAD.CURVE.EASY, -lastY() / segmentLength);
  }

  function resetSprites() {
    var n, i;
    var len = segments.length;
    addSprite(20, SPRITES.BILLBOARD07, -1);
    addSprite(40, SPRITES.BILLBOARD06, -1);
    addSprite(60, SPRITES.BILLBOARD08, -1);
    addSprite(80, SPRITES.BILLBOARD09, -1);
    addSprite(100, SPRITES.BILLBOARD01, -1);
    addSprite(120, SPRITES.BILLBOARD02, -1);
    addSprite(140, SPRITES.BILLBOARD03, -1);
    addSprite(160, SPRITES.BILLBOARD04, -1);
    addSprite(180, SPRITES.BILLBOARD05, -1);

    if (len > 260) {
      addSprite(240, SPRITES.BILLBOARD07, -1.2);
      addSprite(240, SPRITES.BILLBOARD06, 1.2);
      addSprite(len - 25, SPRITES.BILLBOARD07, -1.2);
      addSprite(len - 25, SPRITES.BILLBOARD06, 1.2);
    }

    for (n = 10; n < Math.min(200, len); n += 4 + Math.floor(n / 100)) {
      addSprite(n, SPRITES.PALM_TREE, 0.5 + Math.random() * 0.5);
      addSprite(n, SPRITES.PALM_TREE, 1 + Math.random() * 2);
    }

    var midEnd = Math.min(Math.floor(len * 0.55), len - 40);
    for (n = 220; n < midEnd; n += 5) {
      addSprite(n, SPRITES.COLUMN, 1.1);
      addSprite(n + Util.randomInt(0, 5), SPRITES.TREE1, -1 - Math.random() * 2);
      addSprite(n + Util.randomInt(0, 5), SPRITES.TREE2, -1 - Math.random() * 2);
    }

    for (n = 200; n < len; n += 3) {
      addSprite(n, Util.randomChoice(SPRITES.PLANTS), Util.randomChoice([1, -1]) * (2 + Math.random() * 5));
    }

    var side, sprite, offset;
    for (n = Math.max(400, midEnd); n < len - 50; n += 85) {
      side = Util.randomChoice([1, -1]);
      addSprite(n + Util.randomInt(0, 40), Util.randomChoice(SPRITES.BILLBOARDS), -side);
      for (i = 0; i < 16; i++) {
        sprite = Util.randomChoice(SPRITES.PLANTS);
        offset = side * (1.5 + Math.random());
        addSprite(n + Util.randomInt(0, 45), sprite, offset);
      }
    }
  }

  function resetCars(total) {
    cars = [];
    for (var n = 0; n < total; n++) {
      var offset = Math.random() * Util.randomChoice([-0.8, 0.8]);
      var z = Math.floor(Math.random() * segments.length) * segmentLength;
      var sprite = Util.randomChoice(SPRITES.CARS);
      var cSpeed = maxSpeed / 4 + (Math.random() * maxSpeed) / (sprite === SPRITES.SEMI ? 4 : 2);
      var car = { id: n + 1, offset: offset, z: z, sprite: sprite, speed: cSpeed, percent: 0 };
      var segment = findSegment(car.z);
      segment.cars.push(car);
      cars.push(car);
    }
  }

  function buildMinimap() {
    minimapPts = [];
    if (!segments.length || !elMinimap) return;
    var stepN = Math.max(4, Math.floor(segments.length / 180));
    var raw = [];
    var x = 0;
    var y = 0;
    var angle = 0;
    for (var i = 0; i < segments.length; i += stepN) {
      var seg = segments[i];
      angle += seg.curve * 0.0042 * stepN;
      x += Math.sin(angle);
      y -= Math.cos(angle);
      raw.push({ x: x, y: y, idx: i });
    }
    if (!raw.length) return;
    var minX = raw[0].x, maxX = raw[0].x, minY = raw[0].y, maxY = raw[0].y;
    for (var j = 1; j < raw.length; j++) {
      if (raw[j].x < minX) minX = raw[j].x;
      if (raw[j].x > maxX) maxX = raw[j].x;
      if (raw[j].y < minY) minY = raw[j].y;
      if (raw[j].y > maxY) maxY = raw[j].y;
    }
    var pad = 13;
    var w = elMinimap.width - pad * 2;
    var h = elMinimap.height - pad * 2;
    var spanX = Math.max(1, maxX - minX);
    var spanY = Math.max(1, maxY - minY);
    var scale = Math.min(w / spanX, h / spanY);
    var offX = pad + (w - spanX * scale) / 2;
    var offY = pad + (h - spanY * scale) / 2;
    for (var k = 0; k < raw.length; k++) {
      minimapPts.push({
        x: Math.round(offX + (raw[k].x - minX) * scale),
        y: Math.round(offY + (raw[k].y - minY) * scale),
        t: raw[k].idx / segments.length,
      });
    }
  }

  function renderMinimap() {
    if (!mmCtx || !elMinimap || !minimapPts.length || !trackLength) return;
    var w = elMinimap.width;
    var h = elMinimap.height;
    var progress = Math.max(0, Math.min(0.999, position / trackLength));
    var pctText = Math.floor(progress * 100) + "%";
    setHudText("pct", elMmPct, pctText);

    mmCtx.clearRect(0, 0, w, h);

    // Subtle arcade radar grid
    mmCtx.fillStyle = "#111a33";
    for (var gx = 16; gx < w; gx += 16) mmCtx.fillRect(gx, 0, 1, h);
    for (var gy = 16; gy < h; gy += 16) mmCtx.fillRect(0, gy, w, 1);

    // Full course dark outline + unvisited road
    mmCtx.lineCap = "square";
    mmCtx.lineJoin = "miter";
    mmCtx.beginPath();
    mmCtx.moveTo(minimapPts[0].x, minimapPts[0].y);
    for (var i = 1; i < minimapPts.length; i++) mmCtx.lineTo(minimapPts[i].x, minimapPts[i].y);
    mmCtx.strokeStyle = "#000000";
    mmCtx.lineWidth = 6;
    mmCtx.stroke();
    mmCtx.strokeStyle = "#4d6094";
    mmCtx.lineWidth = 3;
    mmCtx.stroke();

    // Completed lap segment in OutRun cyan
    var curIdx = Math.min(minimapPts.length - 1, Math.floor(progress * (minimapPts.length - 1)));
    if (curIdx > 0) {
      mmCtx.beginPath();
      mmCtx.moveTo(minimapPts[0].x, minimapPts[0].y);
      for (var j = 1; j <= curIdx; j++) mmCtx.lineTo(minimapPts[j].x, minimapPts[j].y);
      mmCtx.strokeStyle = "#48e5ff";
      mmCtx.lineWidth = 3;
      mmCtx.stroke();
    }

    // Start / Finish checkered marker at end of lap
    var fin = minimapPts[minimapPts.length - 1];
    mmCtx.fillStyle = "#000000";
    mmCtx.fillRect(fin.x - 5, fin.y - 5, 10, 10);
    mmCtx.fillStyle = "#ffffff";
    mmCtx.fillRect(fin.x - 4, fin.y - 4, 4, 4);
    mmCtx.fillRect(fin.x, fin.y, 4, 4);
    mmCtx.fillStyle = "#e52521";
    mmCtx.fillRect(fin.x, fin.y - 4, 4, 4);
    mmCtx.fillRect(fin.x - 4, fin.y, 4, 4);

    // Live player pixel dot
    var pt = minimapPts[curIdx];
    mmCtx.fillStyle = "#000000";
    mmCtx.fillRect(pt.x - 5, pt.y - 5, 10, 10);
    mmCtx.fillStyle = "#e52521";
    mmCtx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
    mmCtx.fillStyle = "#ffe135";
    mmCtx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
  }

  function resetRoad() {
    segments = [];
    var carCount = 88;

    if (currentTrack === "straight") {
      // ~1,350 segments (~24-30s high-speed sprint)
      for (var s = 0; s < 3; s++) addStraight(150);
      carCount = 38;
    } else if (currentTrack === "curves") {
      // ~1,635 segments (~32-40s sweeping bends)
      addStraight(ROAD.LENGTH.SHORT);
      addShortSCurves();
      addCurve(60, ROAD.CURVE.MEDIUM, ROAD.HILL.NONE);
      addCurve(50, -ROAD.CURVE.HARD, ROAD.HILL.NONE);
      addStraight(30);
      addCurve(70, ROAD.CURVE.HARD, ROAD.HILL.NONE);
      addShortSCurves();
      addCurve(50, -ROAD.CURVE.MEDIUM, ROAD.HILL.NONE);
      addStraight(50);
      carCount = 68;
    } else if (currentTrack === "hills") {
      // ~1,680 segments (~33-42s rollercoaster hills)
      addStraight(ROAD.LENGTH.SHORT);
      addLowRollingHills(20, ROAD.HILL.LOW);
      addHill(45, ROAD.HILL.HIGH);
      addBumps();
      addHill(50, -ROAD.HILL.HIGH);
      addShortSCurves();
      addHill(45, 55);
      addDownhillToEnd(90);
      carCount = 68;
    } else {
      // Full Course Arcade Sprint (~2,070 segments -> ~35-48s per lap, every classic feature packed in)
      addStraight(ROAD.LENGTH.SHORT);
      addCurve(ROAD.LENGTH.MEDIUM, ROAD.CURVE.MEDIUM, ROAD.HILL.LOW);
      addLowRollingHills(20, ROAD.HILL.LOW);
      addCurve(ROAD.LENGTH.MEDIUM, -ROAD.CURVE.HARD, ROAD.HILL.MEDIUM);
      addBumps();
      addShortSCurves();
      addHill(ROAD.LENGTH.MEDIUM, ROAD.HILL.HIGH);
      addCurve(ROAD.LENGTH.LONG, ROAD.CURVE.MEDIUM, -ROAD.HILL.LOW);
      addStraight(ROAD.LENGTH.SHORT);
      addDownhillToEnd(85);
      carCount = 88;
    }

    resetSprites();
    resetCars(carCount);

    var startIdx = findSegment(playerZ).index;
    if (segments[startIdx + 2]) segments[startIdx + 2].color = COLORS.START;
    if (segments[startIdx + 3]) segments[startIdx + 3].color = COLORS.START;
    for (var n = 0; n < rumbleLength; n++) {
      if (segments[segments.length - 1 - n]) segments[segments.length - 1 - n].color = COLORS.FINISH;
    }

    trackLength = segments.length * segmentLength;
    buildMinimap();
  }

  //=========================================================================
  // TRAFFIC & WORLD UPDATE
  //=========================================================================

  function updateCarOffset(car, carSegment, playerSegment, playerW) {
    var i, j, dir, segment, otherCar, otherCarW;
    var lookahead = 20;
    var carW = car.sprite.w * SPRITES.SCALE;
    if (carSegment.index - playerSegment.index > drawDistance) return 0;

    for (i = 1; i < lookahead; i++) {
      segment = segments[(carSegment.index + i) % segments.length];
      if (segment === playerSegment && car.speed > speed && Util.overlap(playerX, playerW, car.offset, carW, 1.2)) {
        if (playerX > 0.5) dir = -1;
        else if (playerX < -0.5) dir = 1;
        else dir = car.offset > playerX ? 1 : -1;
        return ((dir * (1 / i) * (car.speed - speed)) / maxSpeed);
      }
      for (j = 0; j < segment.cars.length; j++) {
        otherCar = segment.cars[j];
        otherCarW = otherCar.sprite.w * SPRITES.SCALE;
        if (car.speed > otherCar.speed && Util.overlap(car.offset, carW, otherCar.offset, otherCarW, 1.2)) {
          if (otherCar.offset > 0.5) dir = -1;
          else if (otherCar.offset < -0.5) dir = 1;
          else dir = car.offset > otherCar.offset ? 1 : -1;
          return ((dir * (1 / i) * (car.speed - otherCar.speed)) / maxSpeed);
        }
      }
    }
    if (car.offset < -0.9) return 0.1;
    if (car.offset > 0.9) return -0.1;
    return 0;
  }

  function updateCars(dt, playerSegment, playerW) {
    for (var n = 0; n < cars.length; n++) {
      var car = cars[n];
      var oldSegment = findSegment(car.z);
      car.offset = car.offset + updateCarOffset(car, oldSegment, playerSegment, playerW);
      car.z = Util.increase(car.z, dt * car.speed, trackLength);
      car.percent = Util.percentRemaining(car.z, segmentLength);
      var newSegment = findSegment(car.z);
      if (oldSegment !== newSegment) {
        var idx = oldSegment.cars.indexOf(car);
        if (idx >= 0) oldSegment.cars.splice(idx, 1);
        newSegment.cars.push(car);
      }
    }
  }

  function onLapFinished(lapSec) {
    if (!Number.isFinite(lapSec) || lapSec < 5) return;
    lapCount++;
    var prevBest = getBestLap(currentTrack);
    var isBest = prevBest === null || lapSec < prevBest;
    if (isBest) {
      setBestLap(currentTrack, lapSec);
      syncBestDisplay();
      if (elFastWrap) elFastWrap.classList.add("fastest");
      if (elLastWrap) elLastWrap.classList.add("fastest");
    } else {
      if (elFastWrap) elFastWrap.classList.remove("fastest");
      if (elLastWrap) elLastWrap.classList.remove("fastest");
    }
    setHudText("last", elLast, formatTime(lapSec));
    if (elLastWrap) elLastWrap.classList.remove("is-hidden");

    audio.playLap(isBest);
    if (isBest) {
      showToast("★ NEW FASTEST LAP · " + formatTime(lapSec) + " ★", "is-record");
    } else {
      showToast("LAP " + lapCount + " · " + formatTime(lapSec), "");
    }

    // Native Open Web Arcade high-score submission (every genuine completed lap)
    var lapMs = Math.round(lapSec * 1000);
    var board = currentTrack === "final" ? "fastest-lap" : "fastest-lap-" + currentTrack;
    if (window.OWA && typeof window.OWA.score === "function") {
      window.OWA.score(lapMs, { unit: "ms", board: board });
      if (typeof window.OWA.event === "function") {
        window.OWA.event("lap_complete", { track: currentTrack, ms: lapMs, best: isBest });
      }
    }
  }

  function update(dt) {
    if (mode === "paused" || drawerOpen) {
      audio.silenceLoops();
      return;
    }

    var playerSegment = findSegment(position + playerZ);
    var playerW = SPRITES.PLAYER_STRAIGHT.w * SPRITES.SCALE;
    var startPosition = position;

    // Live attract-mode autopilot while the start menu is up
    if (mode === "menu") {
      var targetSpeed = maxSpeed * 0.56;
      speed = speed + (targetSpeed - speed) * Math.min(1, dt * 2.5);
      updateCars(dt, playerSegment, playerW);
      position = Util.increase(position, dt * speed, trackLength);
      // Gently steer toward center road in attract mode
      playerX = playerX * Math.max(0, 1 - dt * 3);
      skyOffset = Util.increase(skyOffset, (skySpeed * playerSegment.curve * (position - startPosition)) / segmentLength, 1);
      hillOffset = Util.increase(hillOffset, (hillSpeed * playerSegment.curve * (position - startPosition)) / segmentLength, 1);
      treeOffset = Util.increase(treeOffset, (treeSpeed * playerSegment.curve * (position - startPosition)) / segmentLength, 1);
      audio.silenceLoops();
      return;
    }

    // Active racing update
    if (crashCooldown > 0) crashCooldown = Math.max(0, crashCooldown - dt);
    if (hitBlinkTime > 0) hitBlinkTime = Math.max(0, hitBlinkTime - dt);
    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);

    var speedPercent = speed / maxSpeed;
    var dx = dt * 2 * speedPercent;

    updateCars(dt, playerSegment, playerW);
    position = Util.increase(position, dt * speed, trackLength);

    if (keyLeft) playerX -= dx;
    else if (keyRight) playerX += dx;

    if (Math.abs(hitNudge) > 0.001) {
      playerX += hitNudge;
      hitNudge *= 0.72;
    } else {
      hitNudge = 0;
    }

    playerX = playerX - dx * speedPercent * playerSegment.curve * centrifugal;

    if (keyFaster) speed = Util.accelerate(speed, accel, dt);
    else if (keySlower) speed = Util.accelerate(speed, breaking, dt);
    else speed = Util.accelerate(speed, decel, dt);

    var playerAbsZ = Util.increase(position, playerZ, trackLength);
    var segCount = segments.length;

    function wrappedDeltaZ(fromZ, toZ) {
      var d = toZ - fromZ;
      if (d > trackLength / 2) d -= trackLength;
      else if (d < -trackLength / 2) d += trackLength;
      return d;
    }

    var offRoad = playerX < -1 || playerX > 1;
    if (offRoad) {
      if (speed > offRoadLimit) speed = Util.accelerate(speed, offRoadDecel, dt);
      if (speed > maxSpeed * 0.1 && Math.random() < 0.45) spawnDust(speedPercent);

      // Check current and immediate next segment so roadside trees/billboards feel solid right at the hood.
      var hitObstacle = false;
      for (var sk = 0; sk <= 1 && !hitObstacle; sk++) {
        var obsSeg = segments[(playerSegment.index + sk) % segCount];
        var obsDz = wrappedDeltaZ(playerAbsZ, obsSeg.p1.world.z);
        if (obsDz < -110 || obsDz > 210) continue;
        for (var n = 0; n < obsSeg.sprites.length; n++) {
          var sprite = obsSeg.sprites[n];
          var spriteW = sprite.source.w * SPRITES.SCALE;
          if (Util.overlap(playerX, playerW, sprite.offset + (spriteW / 2) * (sprite.offset > 0 ? 1 : -1), spriteW, 0.92)) {
            var sev = Math.min(1, Math.max(0.45, speed / maxSpeed));
            speed = maxSpeed / 5;
            position = Util.increase(obsSeg.p1.world.z - 220, -playerZ, trackLength);
            triggerCrash(sev, playerX > 0 ? -1 : 1);
            hitObstacle = true;
            break;
          }
        }
      }
    }

    // Solid 3D car-length collision across neighboring segments (-1..+2) so vehicles have real bumper-to-bumper length.
    var collidedCar = false;
    for (var k = -1; k <= 2 && !collidedCar; k++) {
      var checkSeg = segments[(playerSegment.index + k + segCount) % segCount];
      for (var c = 0; c < checkSeg.cars.length; c++) {
        var car = checkSeg.cars[c];
        var carW = car.sprite.w * SPRITES.SCALE;
        var carFrontDepth = car.sprite === SPRITES.SEMI ? 520 : car.sprite === SPRITES.TRUCK ? 430 : 360;
        var carRearDepth = 135;
        var dz = wrappedDeltaZ(playerAbsZ, car.z);

        if (dz >= -carRearDepth && dz <= carFrontDepth) {
          if (Util.overlap(playerX, playerW, car.offset, carW, 0.94)) {
            var pushDir = playerX < car.offset ? -1 : 1;
            if (dz >= -40 && speed > car.speed * 0.92) {
              // Rear-ended traffic car: bounce cleanly behind its rear bumper.
              var rel = Math.min(1, Math.max(0.38, (speed - car.speed) / maxSpeed));
              speed = Math.min(speed * 0.48, car.speed * 0.82);
              position = Util.increase(car.z - carFrontDepth - 24, -playerZ, trackLength);
              triggerCrash(rel, pushDir);
              collidedCar = true;
              break;
            } else if (dz < -40) {
              // Side-swipe along the car's body: deflect cleanly off its door panel.
              var minSep = (playerW + carW) * 0.52;
              playerX = car.offset + pushDir * minSep;
              speed = Math.max(offRoadLimit * 0.6, speed * 0.84);
              triggerCrash(0.42, pushDir);
              collidedCar = true;
              break;
            }
          } else if (
            dz >= -80 &&
            dz <= 220 &&
            speed > car.speed &&
            speedPercent > 0.68 &&
            Math.abs(playerX - car.offset) < (playerW + carW) * 0.82 &&
            !passedCarIds.has(car.id)
          ) {
            passedCarIds.add(car.id);
            if (passedCarIds.size > 40) passedCarIds.clear();
            audio.playWhoosh();
          }
        }
      }
    }

    playerX = Util.limit(playerX, -3, 3);
    speed = Util.limit(speed, 0, maxSpeed);

    skyOffset = Util.increase(skyOffset, (skySpeed * playerSegment.curve * (position - startPosition)) / segmentLength, 1);
    hillOffset = Util.increase(hillOffset, (hillSpeed * playerSegment.curve * (position - startPosition)) / segmentLength, 1);
    treeOffset = Util.increase(treeOffset, (treeSpeed * playerSegment.curve * (position - startPosition)) / segmentLength, 1);

    if (position > playerZ) {
      if (currentLapTime && startPosition < playerZ) {
        lastLapTime = currentLapTime;
        currentLapTime = 0;
        passedCarIds.clear();
        onLapFinished(lastLapTime);
      } else {
        currentLapTime += dt;
      }
    }

    updateParticles(dt);

    // Update sound engine & HUD
    var cornerLoad = Math.abs(playerSegment.curve) * 0.16 + ((keyLeft || keyRight) ? 0.45 : 0);
    var eng = audio.update(speed / maxSpeed, keyFaster, keySlower, offRoad, cornerLoad, true);
    var mph = Math.round((speed / maxSpeed) * 180);
    setHudText("speed", elSpeed, String(mph));
    setHudText("gear", elGear, String(eng.gear));
    paintRpmLeds(speed > 10 ? eng.rpm : 0);
    setHudText("lap", elLap, formatTime(currentLapTime));
  }

  //=========================================================================
  // RENDER THE WORLD
  //=========================================================================

  function render() {
    if (!background || !sprites || !segments.length) return;

    var baseSegment = findSegment(position);
    var basePercent = Util.percentRemaining(position, segmentLength);
    var playerSegment = findSegment(position + playerZ);
    var playerPercent = Util.percentRemaining(position + playerZ, segmentLength);
    var playerY = Util.interpolate(playerSegment.p1.world.y, playerSegment.p2.world.y, playerPercent);
    var maxy = height;
    var x = 0;
    var dx = -(baseSegment.curve * basePercent);

    ctx.save();
    if (shakeTime > 0 && mode === "playing") {
      var decay = shakeTime / shakeDuration;
      var sx = (Math.random() * 2 - 1) * shakeAmp * decay;
      var sy = (Math.random() * 2 - 1) * shakeAmp * 0.7 * decay;
      ctx.translate(sx, sy);
    }

    ctx.clearRect(-24, -24, width + 48, height + 48);

    Render.background(ctx, background, width, height, BACKGROUND.SKY, skyOffset, resolution * skySpeed * playerY);
    Render.background(ctx, background, width, height, BACKGROUND.HILLS, hillOffset, resolution * hillSpeed * playerY);
    Render.background(ctx, background, width, height, BACKGROUND.TREES, treeOffset, resolution * treeSpeed * playerY);

    var n, i, segment, car, sprite, spriteScale, spriteX, spriteY;

    for (n = 0; n < drawDistance; n++) {
      segment = segments[(baseSegment.index + n) % segments.length];
      segment.looped = segment.index < baseSegment.index;
      segment.fog = Util.exponentialFog(n / drawDistance, fogDensity);
      segment.clip = maxy;

      projectPoint(segment.p1, playerX * roadWidth - x, playerY + cameraHeight, position - (segment.looped ? trackLength : 0));
      projectPoint(segment.p2, playerX * roadWidth - x - dx, playerY + cameraHeight, position - (segment.looped ? trackLength : 0));

      x = x + dx;
      dx = dx + segment.curve;

      if (segment.p1.camera.z <= cameraDepth || segment.p2.screen.y >= segment.p1.screen.y || segment.p2.screen.y >= maxy) {
        continue;
      }

      Render.segment(
        ctx,
        width,
        lanes,
        segment.p1.screen.x,
        segment.p1.screen.y,
        segment.p1.screen.w,
        segment.p2.screen.x,
        segment.p2.screen.y,
        segment.p2.screen.w,
        segment.fog,
        segment.color,
      );

      maxy = segment.p1.screen.y;
    }

    for (n = drawDistance - 1; n > 0; n--) {
      segment = segments[(baseSegment.index + n) % segments.length];

      for (i = 0; i < segment.cars.length; i++) {
        car = segment.cars[i];
        spriteScale = Util.interpolate(segment.p1.screen.scale, segment.p2.screen.scale, car.percent);
        spriteX = Util.interpolate(segment.p1.screen.x, segment.p2.screen.x, car.percent) + spriteScale * car.offset * roadWidth * projHalfW;
        spriteY = Util.interpolate(segment.p1.screen.y, segment.p2.screen.y, car.percent);
        drawSprite(car.sprite, spriteScale, spriteX, spriteY, -0.5, -1, segment.clip);
      }

      for (i = 0; i < segment.sprites.length; i++) {
        sprite = segment.sprites[i];
        spriteScale = segment.p1.screen.scale;
        spriteX = segment.p1.screen.x + spriteScale * sprite.offset * roadWidth * projHalfW;
        spriteY = segment.p1.screen.y;
        drawSprite(sprite.source, spriteScale, spriteX, spriteY, sprite.offset < 0 ? -1 : 0, -1, segment.clip);
      }

      if (segment === playerSegment) {
        var steerDir = mode === "playing" ? speed * (keyLeft ? -1 : keyRight ? 1 : 0) : 0;
        drawPlayer(
          speed / maxSpeed,
          cameraDepth / playerZ,
          width / 2,
          height / 2 - (cameraDepth / playerZ) * Util.interpolate(playerSegment.p1.camera.y, playerSegment.p2.camera.y, playerPercent) * (height / 2),
          steerDir,
          playerSegment.p2.world.y - playerSegment.p1.world.y,
        );
      }
    }

    if (mode === "playing") {
      renderParticles();
      renderSpeedLines(speed / maxSpeed);
      renderMinimap();
    }
    ctx.restore();
  }

  //=========================================================================
  // LIFECYCLE, MENU, PAUSE & SETTINGS DRAWER
  //=========================================================================

  function resetPhysics(rebuildRoad) {
    computeCanvasSize();
    cameraDepth = 1 / Math.tan(((fieldOfView / 2) * Math.PI) / 180);
    playerZ = cameraHeight * cameraDepth;
    if (rebuildRoad || segments.length === 0) resetRoad();
    refreshSettingsUI();
  }

  function resetRun() {
    position = 0;
    playerX = 0;
    speed = 0;
    currentLapTime = 0;
    lastLapTime = null;
    lapCount = 0;
    particles = [];
    passedCarIds.clear();
    shakeTime = 0;
    hitBlinkTime = 0;
    crashCooldown = 0;
    hitNudge = 0;
    keyLeft = keyRight = keyFaster = keySlower = false;
    setHudText("speed", elSpeed, "0");
    setHudText("gear", elGear, "1");
    paintRpmLeds(0);
    setHudText("lap", elLap, "0.0s");
    setHudText("pct", elMmPct, "0%");
    renderMinimap();
    if (elLastWrap) elLastWrap.classList.add("is-hidden");
    if (elFastWrap) elFastWrap.classList.remove("fastest");
    syncBestDisplay();
  }

  function startRace() {
    unlockAudio();
    closeDrawer(true);
    mode = "playing";
    document.body.classList.remove("in-menu");
    if (elMenuOverlay) elMenuOverlay.classList.add("hidden");
    if (elPauseOverlay) elPauseOverlay.classList.add("hidden");
    resetRun();
    audio.playStart();
    syncMusicPlayback();
    if (window.OWA && typeof window.OWA.event === "function") {
      window.OWA.event("race_start", { track: currentTrack });
    }
  }

  function openMenu() {
    closeDrawer(true);
    mode = "menu";
    document.body.classList.add("in-menu");
    if (elPauseOverlay) elPauseOverlay.classList.add("hidden");
    if (elMenuOverlay) elMenuOverlay.classList.remove("hidden");
    keyLeft = keyRight = keyFaster = keySlower = false;
    audio.silenceLoops();
    syncMusicPlayback();
    syncBestDisplay();
  }

  function setPaused(paused) {
    if (mode === "menu") return;
    mode = paused ? "paused" : "playing";
    if (elPauseOverlay) elPauseOverlay.classList.toggle("hidden", !paused);
    if (paused) {
      keyLeft = keyRight = keyFaster = keySlower = false;
      audio.silenceLoops();
    } else {
      unlockAudio();
    }
    syncMusicPlayback();
  }

  function openDrawer() {
    if (drawerOpen) return;
    drawerOpen = true;
    pausedBeforeDrawer = mode === "paused";
    if (elDrawer) elDrawer.classList.add("open");
    if (elDrawerBackdrop) elDrawerBackdrop.classList.add("open");
    keyLeft = keyRight = keyFaster = keySlower = false;
    audio.silenceLoops();
    syncMusicPlayback();
  }

  function closeDrawer(silent) {
    if (!drawerOpen) return;
    drawerOpen = false;
    if (elDrawer) elDrawer.classList.remove("open");
    if (elDrawerBackdrop) elDrawerBackdrop.classList.remove("open");
    if (!silent && mode === "playing" && !pausedBeforeDrawer) {
      syncMusicPlayback();
    }
  }

  function selectTrack(track) {
    if (!TRACK_LABELS[track]) return;
    currentTrack = track;
    document.querySelectorAll("[data-track]").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-track") === track);
    });
    var selTrack = document.getElementById("opt-track");
    if (selTrack) selTrack.value = track;
    resetPhysics(true);
    resetRun();
    syncBestDisplay();
  }

  function refreshSettingsUI() {
    var setVal = function (id, val) {
      var el = document.getElementById(id);
      if (el) el.value = String(val);
    };
    var setTxt = function (id, val) {
      var el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setVal("opt-track", currentTrack);
    setVal("opt-quality", currentQuality);
    setVal("opt-lanes", lanes);
    setVal("opt-roadWidth", roadWidth);
    setVal("opt-cameraHeight", cameraHeight);
    setVal("opt-drawDistance", drawDistance);
    setVal("opt-fieldOfView", fieldOfView);
    setVal("opt-fogDensity", fogDensity);
    setTxt("val-roadWidth", roadWidth);
    setTxt("val-cameraHeight", cameraHeight);
    setTxt("val-drawDistance", drawDistance);
    setTxt("val-fieldOfView", fieldOfView + "°");
    setTxt("val-fogDensity", fogDensity);
    syncAudioButtons();
  }

  //=========================================================================
  // UI, KEYBOARD & TOUCH WIRING
  //=========================================================================

  function wireUI() {
    var onClick = function (id, fn) {
      var el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };

    onClick("btn-start", startRace);
    onClick("btn-menu-settings", function () { unlockAudio(); openDrawer(); });
    onClick("btn-settings", function () { unlockAudio(); drawerOpen ? closeDrawer() : openDrawer(); });
    onClick("btn-drawer-close", function () { closeDrawer(); });
    if (elDrawerBackdrop) elDrawerBackdrop.addEventListener("click", function () { closeDrawer(); });

    onClick("btn-pause", function () {
      if (drawerOpen) { closeDrawer(); return; }
      if (mode === "playing") setPaused(true);
      else if (mode === "paused") setPaused(false);
    });
    onClick("btn-resume", function () { setPaused(false); });
    onClick("btn-restart", function () { startRace(); });
    onClick("btn-pause-settings", function () { openDrawer(); });
    onClick("btn-main-menu", openMenu);

    onClick("btn-sfx", function () {
      unlockAudio();
      sfxEnabled = !sfxEnabled;
      writeStorage("jsracer:sfx", sfxEnabled);
      audio.setEnabled(sfxEnabled);
      syncAudioButtons();
    });

    onClick("btn-music", function () {
      unlockAudio();
      musicEnabled = !musicEnabled;
      writeStorage("jsracer:music", musicEnabled);
      syncAudioButtons();
      syncMusicPlayback();
    });

    document.querySelectorAll("[data-track]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        selectTrack(btn.getAttribute("data-track"));
      });
    });

    var bindRange = function (id, setter) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("input", function () {
        setter(parseInt(el.value, 10));
        resetPhysics(false);
      });
    };

    var selTrack = document.getElementById("opt-track");
    if (selTrack) selTrack.addEventListener("change", function () { selectTrack(selTrack.value); selTrack.blur(); });

    var selQual = document.getElementById("opt-quality");
    if (selQual) selQual.addEventListener("change", function () { currentQuality = selQual.value; resetPhysics(false); selQual.blur(); });

    var selLanes = document.getElementById("opt-lanes");
    if (selLanes) selLanes.addEventListener("change", function () { lanes = parseInt(selLanes.value, 10) || 3; resetPhysics(false); selLanes.blur(); });

    bindRange("opt-roadWidth", function (v) { roadWidth = Util.limit(v, 500, 3000); });
    bindRange("opt-cameraHeight", function (v) { cameraHeight = Util.limit(v, 500, 5000); });
    bindRange("opt-drawDistance", function (v) { drawDistance = Util.limit(v, 100, 500); });
    bindRange("opt-fieldOfView", function (v) { fieldOfView = Util.limit(v, 80, 140); });
    bindRange("opt-fogDensity", function (v) { fogDensity = Util.limit(v, 0, 50); });

    onClick("opt-sfx", function () {
      unlockAudio();
      sfxEnabled = !sfxEnabled;
      writeStorage("jsracer:sfx", sfxEnabled);
      audio.setEnabled(sfxEnabled);
      syncAudioButtons();
    });

    onClick("opt-music", function () {
      unlockAudio();
      musicEnabled = !musicEnabled;
      writeStorage("jsracer:music", musicEnabled);
      syncAudioButtons();
      syncMusicPlayback();
    });

    onClick("opt-fps", function () {
      showFps = !showFps;
      writeStorage("jsracer:fps", showFps);
      syncAudioButtons();
    });

    onClick("btn-reset-defaults", function () {
      currentQuality = DEFAULTS.quality;
      lanes = DEFAULTS.lanes;
      roadWidth = DEFAULTS.roadWidth;
      cameraHeight = DEFAULTS.cameraHeight;
      drawDistance = DEFAULTS.drawDistance;
      fieldOfView = DEFAULTS.fieldOfView;
      fogDensity = DEFAULTS.fogDensity;
      resetPhysics(false);
    });

    // Keyboard controls (Arrows + WASD + P/Esc + R + M + Space/Enter launch)
    document.addEventListener("keydown", function (ev) {
      var code = ev.code || "";
      var kc = ev.keyCode;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].indexOf(code) >= 0) {
        ev.preventDefault();
      }

      if (mode === "menu" && !drawerOpen && (code === "Space" || code === "Enter" || code === "ArrowUp" || code === "KeyW")) {
        startRace();
        return;
      }

      if (code === "Escape" || code === "KeyP") {
        if (drawerOpen) {
          closeDrawer();
        } else if (mode === "playing") {
          setPaused(true);
        } else if (mode === "paused") {
          setPaused(false);
        }
        return;
      }

      if (code === "KeyR" && mode === "playing" && !drawerOpen) {
        startRace();
        return;
      }

      if (code === "KeyM" && !drawerOpen) {
        unlockAudio();
        var next = !(sfxEnabled || musicEnabled);
        sfxEnabled = next;
        musicEnabled = next;
        writeStorage("jsracer:sfx", sfxEnabled);
        writeStorage("jsracer:music", musicEnabled);
        audio.setEnabled(sfxEnabled);
        syncAudioButtons();
        syncMusicPlayback();
        return;
      }

      if (mode !== "playing" || drawerOpen) return;
      unlockAudio();
      if (kc === KEY.LEFT || kc === KEY.A) keyLeft = true;
      if (kc === KEY.RIGHT || kc === KEY.D) keyRight = true;
      if (kc === KEY.UP || kc === KEY.W) keyFaster = true;
      if (kc === KEY.DOWN || kc === KEY.S) keySlower = true;
    });

    document.addEventListener("keyup", function (ev) {
      var kc = ev.keyCode;
      if (kc === KEY.LEFT || kc === KEY.A) keyLeft = false;
      if (kc === KEY.RIGHT || kc === KEY.D) keyRight = false;
      if (kc === KEY.UP || kc === KEY.W) keyFaster = false;
      if (kc === KEY.DOWN || kc === KEY.S) keySlower = false;
    });

    // Touch controls (auto-enabled on coarse pointers or first touch)
    if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) {
      document.body.classList.add("touch-ui");
    }
    window.addEventListener("touchstart", function () {
      document.body.classList.add("touch-ui");
    }, { once: true, passive: true });

    var bindTouch = function (id, setFlag) {
      var btn = document.getElementById(id);
      if (!btn) return;
      var activePointers = new Set();
      var down = function (ev) {
        ev.preventDefault();
        unlockAudio();
        activePointers.add(ev.pointerId);
        btn.classList.add("pressed");
        setFlag(true);
      };
      var up = function (ev) {
        activePointers.delete(ev.pointerId);
        if (activePointers.size === 0) {
          btn.classList.remove("pressed");
          setFlag(false);
        }
      };
      btn.addEventListener("pointerdown", down);
      btn.addEventListener("pointerup", up);
      btn.addEventListener("pointercancel", up);
      btn.addEventListener("pointerleave", up);
    };

    bindTouch("touch-left", function (v) { keyLeft = v; });
    bindTouch("touch-right", function (v) { keyRight = v; });
    bindTouch("touch-gas", function (v) { keyFaster = v; });
    bindTouch("touch-brake", function (v) { keySlower = v; });

    window.addEventListener("blur", function () {
      keyLeft = keyRight = keyFaster = keySlower = false;
      if (mode === "playing") audio.silenceLoops();
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        keyLeft = keyRight = keyFaster = keySlower = false;
        audio.silenceLoops();
        syncMusicPlayback();
      } else if (mode === "playing" && !drawerOpen) {
        syncMusicPlayback();
      }
    });

    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        resetPhysics(false);
      }, 60);
    });
  }

  //=========================================================================
  // BOOT & MAIN LOOP
  //=========================================================================

  wireUI();

  Game.loadImages(["background", "sprites"], function (images) {
    background = images[0];
    sprites = images[1];
    resetPhysics(true);
    resetRun();
    document.body.classList.add("in-menu");
    syncAudioButtons();
    syncBestDisplay();

    var last = Util.timestamp();
    var gdt = 0;

    function frame() {
      var now = Util.timestamp();
      var dt = Math.min(0.25, (now - last) / 1000);
      gdt += dt;
      while (gdt > step) {
        gdt -= step;
        update(step);
      }
      render();
      if (stats) stats.update();
      last = now;
      window.requestAnimationFrame(frame);
    }

    frame();
  });
})();
