import * as THREE from 'three/webgpu';
import { sunDirection } from './atmosphere';
import { U, atmosphere } from './shared';
import { tune } from './tune';
import { createSky } from './sky';

const LATITUDE = 46.4;
const WINTER_DAY = 48; // mid February
const SUMMER_DAY = 195; // mid July

/**
 * Owns time of day and season, and turns them into light: sun or moon as the key light,
 * sky and snow-bounce as ambient, exposure, and the shadow frustum that follows the camera.
 */
export class Environment {
  hour = 10.5;
  /** 0 winter .. 1 summer */
  season = 0;
  /** 0 open sky .. 1 a closed cloud deck, which takes the sun away and leaves flat grey light */
  overcast = 0;
  readonly key: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly sky: THREE.Mesh;
  readonly sunDir = new THREE.Vector3();
  readonly moonDir = new THREE.Vector3();
  readonly lightDir = new THREE.Vector3();
  sunElevation = 0;
  exposure = 1;
  /** 0 day .. 1 night */
  night = 0;
  shadowMapSize = 4096;
  private lastSkyElevation = 99;
  private readonly tmp = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(scene: THREE.Scene, shadowMapSize = 4096) {
    this.shadowMapSize = shadowMapSize;
    this.key = new THREE.DirectionalLight(0xffffff, 1);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.6;
    this.key.shadow.radius = 2.5;
    scene.add(this.key);
    scene.add(this.key.target);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    scene.add(this.hemi);

    this.sky = createSky();
    scene.add(this.sky);
  }

  get dayOfYear(): number {
    return WINTER_DAY + (SUMMER_DAY - WINTER_DAY) * this.season;
  }

  /**
   * @param focus point the camera is looking at
   * @param viewDistance distance from camera to focus, sets shadow coverage
   */
  update(camera: THREE.Camera, focus: THREE.Vector3, viewDistance: number): void {
    sunDirection(this.hour, this.dayOfYear, LATITUDE, this.sunDir);
    // A full moon rides opposite the sun.
    sunDirection(this.hour + 12.4, this.dayOfYear + 182, LATITUDE, this.moonDir);
    this.sunElevation = Math.asin(this.sunDir.y);

    // The sky follows the sun a few rows a frame. All of it at once only for the first sky and
    // where the clock has jumped (a game loaded, a night slept through): there is nothing to blend from.
    const jumped = Math.abs(this.sunElevation - this.lastSkyElevation) > 0.5;
    this.lastSkyElevation = this.sunElevation;
    if (jumped) atmosphere.update(this.sunElevation);
    else if (tune.skySlices) atmosphere.follow(this.sunElevation);
    else if (Math.abs(this.sunElevation - atmosphere.shown) > 0.0015) atmosphere.update(this.sunElevation);
    atmosphere.light(this.sunElevation);
    const st = atmosphere.state;

    // Key light: sun while it is up, then a gap at dusk, then the moon.
    const sunUp = smooth(-0.06, -0.03, this.sunElevation);
    const moonUp = (1 - smooth(-0.14, -0.07, this.sunElevation)) * smooth(0.02, 0.2, this.moonDir.y);
    this.night = 1 - smooth(-0.2, -0.04, this.sunElevation);
    const keyColor = this.key.color;
    if (sunUp > 0.001) {
      this.lightDir.copy(this.sunDir);
      keyColor.copy(st.sunLight);
    } else {
      this.lightDir.copy(this.moonDir);
      keyColor.setRGB(0.11, 0.15, 0.225).multiplyScalar(moonUp);
    }
    if (this.lightDir.y < 0.02) {
      this.lightDir.y = 0.02;
      this.lightDir.normalize();
    }
    this.key.intensity = 1;
    // Under a closed deck the sun barely gets through; what it loses arrives as even grey light
    // from the whole sky.
    const through = 1 - 0.9 * this.overcast;
    const lost = lum(keyColor) * Math.max(0, this.lightDir.y) * (1 - through) * 0.3;
    keyColor.multiplyScalar(through);

    // Ambient: the sky dome above, light bounced off snow or grass below.
    const groundAlbedo = this.tmpColor.setRGB(0.82, 0.86, 0.92).lerp(this.summerGround, this.season);
    const moonFill = this.tmpColor2.setRGB(0.027, 0.038, 0.068).multiplyScalar(moonUp);
    this.hemi.color.copy(st.skyIrradiance).add(moonFill);
    if (this.overcast > 0.001) {
      const grey = lum(this.hemi.color) * (1 - 0.25 * this.overcast) + lost;
      this.hemi.color.lerp(this.tmpColor3.setRGB(grey * 0.97, grey, grey * 1.05), this.overcast);
    }
    const direct = Math.max(0, this.lightDir.y);
    this.hemi.groundColor.setRGB(
      (this.hemi.color.r + keyColor.r * direct) * groundAlbedo.r * 0.5,
      (this.hemi.color.g + keyColor.g * direct) * groundAlbedo.g * 0.5,
      (this.hemi.color.b + keyColor.b * direct) * groundAlbedo.b * 0.5,
    );

    // Exposure follows overall brightness the way an eye or camera would, but only part-way.
    const key = lum(keyColor) * Math.max(direct, 0.12) + lum(this.hemi.color);
    const ref = 3.4;
    // the eye opens up under a grey sky: snow still reads as white, only flatter
    this.exposure = Math.min(26, Math.max(0.5, 0.645 * Math.pow(ref / Math.max(key, 1e-4), 0.5))) * (1 + 0.4 * this.overcast);

    U.sunDir.value.copy(this.sunDir);
    U.moonDir.value.copy(this.moonDir);
    U.lightDir.value.copy(this.lightDir);
    U.sunColor.value.copy(st.sunLight).multiplyScalar(through);
    U.cloudLight.value.copy(st.cloudLight).multiplyScalar(1 - 0.8 * this.overcast);
    U.overcast.value = this.overcast;
    U.ambient.value.copy(this.hemi.color);
    U.season.value = this.season;
    U.night.value = this.night;
    U.lamps.value = 1 - smooth(-0.01, 0.075, this.sunElevation);

    this.fitShadow(focus, viewDistance);

    this.sky.position.copy(camera.position);
  }

  private readonly tmpColor = new THREE.Color();
  private readonly tmpColor2 = new THREE.Color();
  private readonly tmpColor3 = new THREE.Color();
  private readonly summerGround = new THREE.Color(0.2, 0.3, 0.12);

  /** Centre the shadow map on the focus point, snapped to texels so shadows do not swim. */
  private fitShadow(focus: THREE.Vector3, viewDistance: number): void {
    const radius = Math.min(2600, Math.max(90, viewDistance * 0.95));
    const cam = this.key.shadow.camera;
    const depth = radius * 2.5 + 900;
    const dir = this.lightDir;
    this.right.set(0, 1, 0).cross(dir).normalize();
    this.up.copy(dir).cross(this.right).normalize();
    const texel = (radius * 2) / this.shadowMapSize;
    const cx = Math.round(focus.dot(this.right) / texel) * texel;
    const cy = Math.round(focus.dot(this.up) / texel) * texel;
    const cz = focus.dot(dir);
    this.tmp.set(0, 0, 0).addScaledVector(this.right, cx).addScaledVector(this.up, cy).addScaledVector(dir, cz);
    this.key.target.position.copy(this.tmp);
    this.key.position.copy(this.tmp).addScaledVector(dir, depth);
    this.key.target.updateMatrixWorld();
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 10;
    cam.far = depth * 2;
    cam.updateProjectionMatrix();
    this.key.shadow.normalBias = Math.max(0.25, texel * 1.6);
    // (where this map does not reach, the forest takes a reckoned shade: beyondShadowMap in lighting.ts)
    U.shadowCentre.value.copy(this.tmp);
    U.shadowRight.value.copy(this.right);
    U.shadowUp.value.copy(this.up);
    U.shadowReach.value = radius;
  }
}

function lum(c: THREE.Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
