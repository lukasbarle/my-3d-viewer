import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

const DEFAULT_STATUS = "Drop a .glb file here, use Upload GLB, or load the built-in demo block.";

type RangeProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  setValue: React.Dispatch<React.SetStateAction<number>>;
};

type MaterialEntry = {
  id: string;
  name: string;
  color: string;
  emissive: string;
  metalness: number;
  roughness: number;
  envMapIntensity: number;
  opacity: number;
  transparent: boolean;
  visible: boolean;
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const currentModelRef = useRef<THREE.Object3D | null>(null);
  const frameRef = useRef<number | null>(null);
  const clockRef = useRef(new THREE.Clock());
  const isMountedRef = useRef(false);
  const pmremGeneratorRef = useRef<THREE.PMREMGenerator | null>(null);
  const defaultEnvTextureRef = useRef<THREE.Texture | null>(null);
  const customEnvTextureRef = useRef<THREE.Texture | null>(null);

  const [status, setStatus] = useState(DEFAULT_STATUS);
  const [envStrength, setEnvStrength] = useState(0.3);
  const [metalEnvBoost, setMetalEnvBoost] = useState(1.35);
  const [keyIntensity, setKeyIntensity] = useState(1.4);
  const [fillIntensity, setFillIntensity] = useState(0.42);
  const [rimIntensity, setRimIntensity] = useState(0.72);
  const [shadowOpacity, setShadowOpacity] = useState(0.18);
  const [exposure, setExposure] = useState(1.08);
  const [fov, setFov] = useState(24);
  const [autoRotate, setAutoRotate] = useState(false);
  const [useCustomHdri, setUseCustomHdri] = useState(false);
  const [hdriName, setHdriName] = useState<string | null>(null);
  const [materialEntries, setMaterialEntries] = useState<MaterialEntry[]>([]);
  const materialMapRef = useRef<Map<string, THREE.MeshStandardMaterial>>(new Map());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const parseFloatParam = (key: string, defaultValue: number) => {
      const val = params.get(key);
      return val ? parseFloat(val) || defaultValue : defaultValue;
    };
    const parseBoolParam = (key: string, defaultValue: boolean) => {
      const val = params.get(key);
      return val !== null ? val === 'true' : defaultValue;
    };

    setEnvStrength(parseFloatParam('envStrength', 0.3));
    setMetalEnvBoost(parseFloatParam('metalEnvBoost', 1.35));
    setKeyIntensity(parseFloatParam('keyIntensity', 1.4));
    setFillIntensity(parseFloatParam('fillIntensity', 0.42));
    setRimIntensity(parseFloatParam('rimIntensity', 0.72));
    setShadowOpacity(parseFloatParam('shadowOpacity', 0.18));
    setExposure(parseFloatParam('exposure', 0.92));
    setFov(parseFloatParam('fov', 24));
    setAutoRotate(parseBoolParam('autoRotate', false));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    params.set('envStrength', envStrength.toString());
    params.set('metalEnvBoost', metalEnvBoost.toString());
    params.set('keyIntensity', keyIntensity.toString());
    params.set('fillIntensity', fillIntensity.toString());
    params.set('rimIntensity', rimIntensity.toString());
    params.set('shadowOpacity', shadowOpacity.toString());
    params.set('exposure', exposure.toString());
    params.set('fov', fov.toString());
    params.set('autoRotate', autoRotate.toString());
    const newUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, '', newUrl);
  }, [envStrength, metalEnvBoost, keyIntensity, fillIntensity, rimIntensity, shadowOpacity, exposure, fov, autoRotate]);

  const preset = useMemo(
    () => ({
      backgroundColor: "#ffffff",
      keyColor: "#ffffff",
      fillColor: "#e5e7eb",
      rimColor: "#f3f4f6",
    }),
    []
  );

  const safeSetStatus = useCallback((nextStatus: string) => {
    if (isMountedRef.current) {
      setStatus(nextStatus);
    }
  }, []);

  const disposeHierarchy = useCallback((root: THREE.Object3D | null) => {
    if (!root) return;

    root.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;

      mesh.geometry?.dispose();

      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material: THREE.Material) => {
        if (!material) return;

        Object.values(material).forEach((value) => {
          const maybeTexture = value as THREE.Texture | undefined;
          if (
            maybeTexture &&
            typeof maybeTexture === "object" &&
            "isTexture" in maybeTexture &&
            maybeTexture.isTexture
          ) {
            maybeTexture.dispose();
          }
        });

        material.dispose?.();
      });
    });
  }, []);

  const disposeCurrentModel = useCallback(() => {
    const scene = sceneRef.current;
    const currentModel = currentModelRef.current;

    if (scene && currentModel) {
      scene.remove(currentModel);
      disposeHierarchy(currentModel);
    }

    currentModelRef.current = null;

    if (mixerRef.current) {
      mixerRef.current.stopAllAction();
      mixerRef.current = null;
    }
  }, [disposeHierarchy]);

  const disposeCustomEnvironment = useCallback(() => {
    if (customEnvTextureRef.current) {
      customEnvTextureRef.current.dispose();
      customEnvTextureRef.current = null;
    }
    setHdriName(null);
    setUseCustomHdri(false);
  }, []);

  const applyEnvironmentTexture = useCallback((mode: "default" | "custom") => {
    const scene = sceneRef.current;
    if (!scene) return;

    const texture = mode === "custom" ? customEnvTextureRef.current : defaultEnvTextureRef.current;
    scene.environment = texture ?? defaultEnvTextureRef.current ?? null;
  }, []);

  const collectMaterials = useCallback((root: THREE.Object3D) => {
    const entries: MaterialEntry[] = [];
    const map = new Map<string, THREE.MeshStandardMaterial>();

    root.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;

      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material) => {
        if (!material) return;
        if (Array.isArray(material)) return;

        const standardMaterial = material as THREE.MeshStandardMaterial;
        if (!("isMeshStandardMaterial" in standardMaterial) || !standardMaterial.isMeshStandardMaterial) {
          return;
        }

        if (map.has(standardMaterial.uuid)) return;

        const color = standardMaterial.color ? `#${standardMaterial.color.getHexString()}` : "#ffffff";
        const emissive = standardMaterial.emissive ? `#${standardMaterial.emissive.getHexString()}` : "#000000";

        map.set(standardMaterial.uuid, standardMaterial);
        entries.push({
          id: standardMaterial.uuid,
          name: standardMaterial.name || `Material ${entries.length + 1}`,
          color,
          emissive,
          metalness: standardMaterial.metalness,
          roughness: standardMaterial.roughness,
          envMapIntensity: standardMaterial.envMapIntensity ?? 1,
          opacity: standardMaterial.opacity,
          transparent: standardMaterial.transparent,
          visible: standardMaterial.visible,
        });
      });
    });

    materialMapRef.current = map;
    setMaterialEntries(entries);
  }, []);

  const updateMaterialProperty = useCallback(
    (id: string, field: keyof MaterialEntry, value: string | number | boolean) => {
      const material = materialMapRef.current.get(id);
      if (!material) return;

      if (field === "color" && typeof value === "string") {
        material.color.set(value);
      } else if (field === "emissive" && typeof value === "string") {
        material.emissive.set(value);
      } else if (field === "metalness" && typeof value === "number") {
        material.metalness = value;
      } else if (field === "roughness" && typeof value === "number") {
        material.roughness = value;
      } else if (field === "envMapIntensity" && typeof value === "number") {
        material.envMapIntensity = value;
      } else if (field === "opacity" && typeof value === "number") {
        material.opacity = value;
      } else if (field === "transparent" && typeof value === "boolean") {
        material.transparent = value;
      } else if (field === "visible" && typeof value === "boolean") {
        material.visible = value;
      }
      material.needsUpdate = true;

      setMaterialEntries((prev) =>
        prev.map((entry) => (entry.id === id ? { ...entry, [field]: value } : entry))
      );
    },
    []
  );

  const applyStudioMaterialTweaks = useCallback(
    (root: THREE.Object3D) => {
      root.traverse((obj: THREE.Object3D) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;

        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach((material: THREE.Material) => {
          const standardMaterial = material as THREE.MeshStandardMaterial;
          if (!("isMeshStandardMaterial" in standardMaterial) || !standardMaterial.isMeshStandardMaterial) {
            return;
          }

          if (standardMaterial.map) {
            standardMaterial.map.colorSpace = THREE.SRGBColorSpace;
          }
          if (standardMaterial.emissiveMap) {
            standardMaterial.emissiveMap.colorSpace = THREE.SRGBColorSpace;
          }

          const hasMetalnessMap = Boolean(standardMaterial.metalnessMap);
          const hasRoughnessMap = Boolean(standardMaterial.roughnessMap);
          const isLikelyMetal = hasMetalnessMap || standardMaterial.metalness >= 0.55;

          if (isLikelyMetal) {
            standardMaterial.metalness = Math.max(standardMaterial.metalness, 0.85);
            if (!hasRoughnessMap) {
              standardMaterial.roughness = THREE.MathUtils.clamp(standardMaterial.roughness, 0.16, 0.34);
            }
          } else {
            standardMaterial.metalness = THREE.MathUtils.clamp(standardMaterial.metalness, 0, 0.12);
            if (!hasRoughnessMap) {
              standardMaterial.roughness = THREE.MathUtils.clamp(standardMaterial.roughness, 0.42, 0.72);
            }
          }

          standardMaterial.needsUpdate = true;
        });
      });
    },
    []
  );

  const frameModel = useCallback((root: THREE.Object3D) => {
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!scene || !camera || !controls) return;

    const originalBox = new THREE.Box3().setFromObject(root);
    const center = new THREE.Vector3();
    originalBox.getCenter(center);
    root.position.sub(center);

    const box = new THREE.Box3().setFromObject(root);
    const adjustedSize = new THREE.Vector3();
    box.getSize(adjustedSize);

    const maxDim = Math.max(adjustedSize.x, adjustedSize.y, adjustedSize.z, 0.5);
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const distance = Math.max(2.5, (maxDim * 0.9) / Math.tan(fovRad / 2)) * 1.55;

    camera.position.set(maxDim * 0.8, Math.max(adjustedSize.y * 0.9, 1.2), distance);
    controls.target.set(0, adjustedSize.y * 0.38, 0);
    camera.near = Math.max(0.05, maxDim / 100);
    camera.far = Math.max(50, maxDim * 30);
    camera.updateProjectionMatrix();
    controls.update();

    const floor = scene.getObjectByName("floor") as THREE.Mesh | undefined;
    if (floor) {
      floor.position.y = box.min.y - 0.001;
    }
  }, []);

  const attachModelToScene = useCallback(
    (root: THREE.Object3D, animations: THREE.AnimationClip[] = [], modelLabel = "model") => {
      const scene = sceneRef.current;
      if (!scene) {
        safeSetStatus("Viewer is not ready yet. Please try again.");
        return;
      }

      disposeCurrentModel();

      root.rotation.y = -0.24;
      applyStudioMaterialTweaks(root);
      scene.add(root);
      currentModelRef.current = root;
      frameModel(root);
      collectMaterials(root);

      if (animations.length > 0) {
        const mixer = new THREE.AnimationMixer(root);
        animations.forEach((clip) => mixer.clipAction(clip).play());
        mixerRef.current = mixer;
      }

      safeSetStatus(`Loaded ${modelLabel}`);
    },
    [applyStudioMaterialTweaks, collectMaterials, disposeCurrentModel, frameModel, safeSetStatus]
  );

  const loadDemoModel = useCallback(() => {
    const root = new THREE.Group();

    const tableTop = new THREE.Mesh(
      new THREE.BoxGeometry(2.35, 0.12, 1.3),
      new THREE.MeshStandardMaterial({
        color: "#77553b",
        roughness: 0.54,
        metalness: 0.05,
      })
    );
    tableTop.position.y = 0.74;
    root.add(tableTop);

    const legGeometry = new THREE.CylinderGeometry(0.04, 0.075, 0.78, 10);
    const legMaterial = new THREE.MeshStandardMaterial({
      color: "#5d3e2b",
      roughness: 0.56,
      metalness: 0.03,
    });

    const legPositions: Array<[number, number, number]> = [
      [-1.02, 0.35, -0.53],
      [1.02, 0.35, -0.53],
      [-1.02, 0.35, 0.53],
      [1.02, 0.35, 0.53],
    ];

    legPositions.forEach(([x, y, z]) => {
      const leg = new THREE.Mesh(legGeometry, legMaterial.clone());
      leg.position.set(x, y, z);
      root.add(leg);
    });

    attachModelToScene(root, [], "demo block");
  }, [attachModelToScene]);

  const parseGlbFile = useCallback(async (file: File) => {
    const renderer = rendererRef.current;
    if (!renderer) {
      throw new Error("Renderer is not ready yet.");
    }

    const loader = new GLTFLoader();

    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/");

    const ktx2Loader = new KTX2Loader();
    ktx2Loader
      .setTranscoderPath("https://cdn.jsdelivr.net/npm/three@0.181.1/examples/jsm/libs/basis/")
      .detectSupport(renderer);

    loader.setDRACOLoader(dracoLoader);
    loader.setKTX2Loader(ktx2Loader);
    loader.setMeshoptDecoder(MeshoptDecoder);

    const arrayBuffer = await file.arrayBuffer();

    try {
      return await loader.parseAsync(arrayBuffer, "");
    } finally {
      dracoLoader.dispose();
      ktx2Loader.dispose();
    }
  }, []);

  const loadFile = useCallback(
    async (file?: File | null) => {
      if (!file) return;

      const lowerName = file.name.toLowerCase();
      if (!lowerName.endsWith(".glb")) {
        safeSetStatus("This viewer currently supports .glb files only.");
        return;
      }

      try {
        safeSetStatus(`Loading ${file.name}...`);
        const gltf = await parseGlbFile(file);
        const root = gltf.scene || gltf.scenes?.[0];

        if (!root) {
          safeSetStatus("The GLB was parsed, but no scene was found inside it.");
          return;
        }

        attachModelToScene(root, gltf.animations || [], file.name);
      } catch (error) {
        console.error("GLB load failed:", error);
        const message = error instanceof Error ? error.message : "Unknown error";
        safeSetStatus(`Failed to load GLB: ${message}`);
      }
    },
    [attachModelToScene, parseGlbFile, safeSetStatus]
  );

  const loadHdriFile = useCallback(
    async (file?: File | null) => {
      if (!file) return;

      const lowerName = file.name.toLowerCase();
      if (!lowerName.endsWith(".hdr")) {
        safeSetStatus("HDRI upload currently supports .hdr files only.");
        return;
      }

      const pmremGenerator = pmremGeneratorRef.current;
      if (!pmremGenerator) {
        safeSetStatus("Viewer is not ready for HDRI loading yet.");
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      const loader = new RGBELoader();

      try {
        safeSetStatus(`Loading HDRI ${file.name}...`);
        const hdriTexture = await loader.loadAsync(objectUrl);
        const envTarget = pmremGenerator.fromEquirectangular(hdriTexture);
        hdriTexture.dispose();

        if (customEnvTextureRef.current) {
          customEnvTextureRef.current.dispose();
        }

        customEnvTextureRef.current = envTarget.texture;
        setHdriName(file.name);
        setUseCustomHdri(true);
        applyEnvironmentTexture("custom");
        safeSetStatus(`Loaded HDRI ${file.name}`);
      } catch (error) {
        console.error("HDRI load failed:", error);
        const message = error instanceof Error ? error.message : "Unknown error";
        safeSetStatus(`Failed to load HDRI: ${message}`);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    },
    [applyEnvironmentTexture, safeSetStatus]
  );

  useEffect(() => {
    isMountedRef.current = true;

    const mount = mountRef.current;
    if (!mount) {
      safeSetStatus("Viewer mount element was not found.");
      return () => {
        isMountedRef.current = false;
      };
    }

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(preset.backgroundColor);

    const width = Math.max(mount.clientWidth, 1);
    const height = Math.max(mount.clientHeight, 1);

    const camera = new THREE.PerspectiveCamera(24, width / height, 0.1, 100);
    camera.position.set(2.7, 1.5, 4.9);
    camera.lookAt(0, 0.9, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    (renderer as unknown as { physicallyCorrectLights: boolean }).physicallyCorrectLights = true;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileCubemapShader();
    pmremGeneratorRef.current = pmremGenerator;

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color("#ffffff");
    envScene.add(new THREE.AmbientLight(0xffffff, 0.15));

    const makeLightPanel = (
      widthValue: number,
      heightValue: number,
      x: number,
      y: number,
      z: number,
      rotY = 0
    ) => {
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(widthValue, heightValue),
        new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
      );
      panel.position.set(x, y, z);
      panel.rotation.y = rotY;
      envScene.add(panel);
    };

    makeLightPanel(8, 6, -4.5, 3.8, 1.5, Math.PI * 0.18);
    makeLightPanel(6, 5, 4.8, 2.4, 0.5, -Math.PI * 0.28);
    makeLightPanel(5, 3.5, 0, 5.5, -1.8, Math.PI);
    makeLightPanel(10, 4, 0, 1.5, -6.5, 0);

    const envRenderTarget = pmremGenerator.fromScene(envScene, 0.04);
    defaultEnvTextureRef.current = envRenderTarget.texture;
    scene.environment = defaultEnvTextureRef.current;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.9, 0);
    controls.minDistance = 2;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.65;
    controlsRef.current = controls;

    const ambient = new THREE.AmbientLight(0xffffff, 0.3);
    ambient.name = "ambient";
    scene.add(ambient);

    const key = new THREE.DirectionalLight(new THREE.Color(preset.keyColor), 1.4);
    key.name = "key";
    key.position.set(-2.6, 3.6, 2.8);
    key.castShadow = true;
    key.shadow.mapSize.width = 2048;
    key.shadow.mapSize.height = 2048;
    key.shadow.camera.near = 0.1;
    key.shadow.camera.far = 20;
    key.shadow.camera.left = -5;
    key.shadow.camera.right = 5;
    key.shadow.camera.top = 5;
    key.shadow.camera.bottom = -5;
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 8;
    scene.add(key);

    const fill = new THREE.DirectionalLight(new THREE.Color(preset.fillColor), 0.42);
    fill.name = "fill";
    fill.position.set(4.2, 1.5, 2.2);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(new THREE.Color(preset.rimColor), 0.72);
    rim.name = "rim";
    rim.position.set(2.8, 2.4, -3.6);
    scene.add(rim);

    const hemisphere = new THREE.HemisphereLight(0xffffff, 0x444455, 0.15);
    hemisphere.name = "hemisphere";
    scene.add(hemisphere);

    const softFillLeft = new THREE.DirectionalLight(0xffffff, 0.22);
    softFillLeft.name = "softFillLeft";
    softFillLeft.position.set(-5, 3.2, -2.8);
    softFillLeft.target.position.set(0, 0, 0);
    softFillLeft.castShadow = false;
    scene.add(softFillLeft);
    scene.add(softFillLeft.target);

    const softFillRight = new THREE.DirectionalLight(0xffffff, 0.18);
    softFillRight.name = "softFillRight";
    softFillRight.position.set(5, 4.1, 3.4);
    softFillRight.target.position.set(0, 0, 0);
    softFillRight.castShadow = false;
    scene.add(softFillRight);
    scene.add(softFillRight.target);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.18 })
    );
    floor.name = "floor";
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    scene.add(floor);

    const animate = () => {
      frameRef.current = window.requestAnimationFrame(animate);
      const delta = clockRef.current.getDelta();

      if (mixerRef.current) {
        mixerRef.current.update(delta);
      }

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      const localMount = mountRef.current;
      const localRenderer = rendererRef.current;
      const localCamera = cameraRef.current;
      if (!localMount || !localRenderer || !localCamera) return;

      const nextWidth = Math.max(localMount.clientWidth, 1);
      const nextHeight = Math.max(localMount.clientHeight, 1);
      localRenderer.setSize(nextWidth, nextHeight);
      localCamera.aspect = nextWidth / nextHeight;
      localCamera.updateProjectionMatrix();
    };

    window.addEventListener("resize", onResize);

    return () => {
      isMountedRef.current = false;
      window.removeEventListener("resize", onResize);

      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }

      disposeCurrentModel();
      disposeCustomEnvironment();

      if (controlsRef.current) {
        controlsRef.current.dispose();
        controlsRef.current = null;
      }

      scene.traverse((obj: THREE.Object3D) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const material = mesh.material;
          if (Array.isArray(material)) {
            material.forEach((entry) => entry.dispose?.());
          } else {
            material?.dispose?.();
          }
        }
      });

      if (defaultEnvTextureRef.current) {
        defaultEnvTextureRef.current.dispose();
        defaultEnvTextureRef.current = null;
      }

      pmremGenerator.dispose();
      pmremGeneratorRef.current = null;

      renderer.dispose();
      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }

      rendererRef.current = null;
      cameraRef.current = null;
      sceneRef.current = null;
    };
  }, [disposeCurrentModel, disposeCustomEnvironment, preset, safeSetStatus]);

  useEffect(() => {
    if (!cameraRef.current) return;
    cameraRef.current.fov = fov;
    cameraRef.current.updateProjectionMatrix();
  }, [fov]);

  useEffect(() => {
    loadDemoModel();
  }, [loadDemoModel]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const ambient = scene.getObjectByName("ambient") as THREE.AmbientLight | null;
    const key = scene.getObjectByName("key") as THREE.DirectionalLight | null;
    const fill = scene.getObjectByName("fill") as THREE.DirectionalLight | null;
    const rim = scene.getObjectByName("rim") as THREE.DirectionalLight | null;
    const floor = scene.getObjectByName("floor") as THREE.Mesh | null;

    if (ambient) ambient.intensity = envStrength;
    if (key) key.intensity = keyIntensity;
    if (fill) fill.intensity = fillIntensity;
    if (rim) rim.intensity = rimIntensity;

    const floorMaterial = floor?.material;
    if (floorMaterial && !Array.isArray(floorMaterial) && "opacity" in floorMaterial) {
      floorMaterial.opacity = shadowOpacity;
      floorMaterial.needsUpdate = true;
    }

    currentModelRef.current?.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material: THREE.Material) => {
        const standardMaterial = material as THREE.MeshStandardMaterial;
        if (!("isMeshStandardMaterial" in standardMaterial) || !standardMaterial.isMeshStandardMaterial) {
          return;
        }

        const isLikelyMetal = Boolean(standardMaterial.metalnessMap) || standardMaterial.metalness >= 0.55;
        standardMaterial.envMapIntensity = isLikelyMetal ? metalEnvBoost : 0.45;
        standardMaterial.needsUpdate = true;
      });
    });
  }, [envStrength, fillIntensity, keyIntensity, metalEnvBoost, rimIntensity, shadowOpacity]);

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  useEffect(() => {
    applyEnvironmentTexture(useCustomHdri ? "custom" : "default");
  }, [applyEnvironmentTexture, useCustomHdri]);

  const onDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      loadFile(files[0]);
    }
  }, [loadFile]);

  const onDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  }, []);

  const panelStyle: React.CSSProperties = {
    background: "rgba(255,255,255,0.88)",
    border: "1px solid rgba(0,0,0,0.08)",
    borderRadius: 18,
    padding: 14,
    boxShadow: "0 8px 30px rgba(0,0,0,0.06)",
    backdropFilter: "blur(8px)",
  };

  const buttonStyle: React.CSSProperties = {
    padding: "10px 14px",
    borderRadius: 14,
    border: "1px solid rgba(0,0,0,0.1)",
    background: "white",
    cursor: "pointer",
    fontSize: 14,
  };

  return (
    <div style={{ height: "100vh", minHeight: "100vh", overflow: "hidden", background: "#ffffff", color: "#111", display: "flex", flexDirection: "column" }}>
      <div
        style={{
          borderBottom: "1px solid rgba(0,0,0,0.08)",
          padding: "16px 20px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Three.js Studio GLB Test Viewer</h1>
          <p style={{ margin: "6px 0 0", color: "rgba(0,0,0,0.6)", fontSize: 14 }}>
            White studio background, better metal reflections, and optional HDRI upload.
          </p>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <label style={{ ...buttonStyle, display: "inline-block" }}>
            Upload GLB
            <input
              type="file"
              accept=".glb,model/gltf-binary"
              style={{ display: "none" }}
              onChange={(e) => void loadFile(e.target.files?.[0] ?? null)}
            />
          </label>

          <label style={{ ...buttonStyle, display: "inline-block" }}>
            Upload HDRI
            <input
              type="file"
              accept=".hdr,image/vnd.radiance"
              style={{ display: "none" }}
              onChange={(e) => void loadHdriFile(e.target.files?.[0] ?? null)}
            />
          </label>

          <button style={buttonStyle} onClick={loadDemoModel}>
            Load demo block
          </button>

          <button
            style={{ ...buttonStyle, opacity: customEnvTextureRef.current ? 1 : 0.5 }}
            onClick={() => setUseCustomHdri((value) => !value)}
            disabled={!customEnvTextureRef.current}
          >
            {useCustomHdri ? "Use studio env" : "Use uploaded HDRI"}
          </button>

          <button style={buttonStyle} onClick={() => setAutoRotate((value) => !value)}>
            {autoRotate ? "Stop rotate" : "Auto rotate"}
          </button>

          <button
            style={buttonStyle}
            onClick={() => navigator.clipboard.writeText(window.location.href)}
          >
            Copy Settings URL
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", flex: 1, minHeight: 0 }}>
        <div style={{ position: "relative", minHeight: "70vh" }} onDrop={onDrop} onDragOver={onDragOver}>
          <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />

          <div style={{ ...panelStyle, position: "absolute", left: 16, top: 16, maxWidth: 420 }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>Status</div>
            <div style={{ fontSize: 14, color: "rgba(0,0,0,0.65)", marginTop: 4 }}>{status}</div>
            <div style={{ fontSize: 12, color: "rgba(0,0,0,0.45)", marginTop: 8 }}>
              Environment: {useCustomHdri && hdriName ? `Custom HDRI (${hdriName})` : "Built-in studio light rig"}
            </div>
          </div>
        </div>

        <aside
          style={{
            borderLeft: "1px solid rgba(0,0,0,0.08)",
            background: "#f7f7f7",
            padding: 20,
            overflowY: "auto",
            minHeight: 0,
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Studio Controls</h2>

          <Range label="Key light" value={keyIntensity} min={0} max={3} step={0.01} setValue={setKeyIntensity} />
          <Range label="Fill light" value={fillIntensity} min={0} max={2} step={0.01} setValue={setFillIntensity} />
          <Range label="Rim light" value={rimIntensity} min={0} max={2} step={0.01} setValue={setRimIntensity} />
          <Range label="Ambient / env" value={envStrength} min={0} max={1.2} step={0.01} setValue={setEnvStrength} />
          <Range label="Metal reflections" value={metalEnvBoost} min={0.4} max={2.4} step={0.01} setValue={setMetalEnvBoost} />
          <Range label="Shadow opacity" value={shadowOpacity} min={0} max={0.8} step={0.01} setValue={setShadowOpacity} />
          <Range label="Exposure" value={exposure} min={0.4} max={1.4} step={0.01} setValue={setExposure} />
          <Range label="FOV" value={fov} min={16} max={45} step={1} setValue={setFov} />

          <div style={{ ...panelStyle, marginTop: 16 }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>Quick test checklist</div>
            <div style={{ fontSize: 13, color: "rgba(0,0,0,0.65)", lineHeight: 1.5 }}>
              1. Demo block loads on startup
              <br />
              2. Uploading a GLB works
              <br />
              3. Non-GLB file shows validation message
              <br />
              4. Metallic surfaces get stronger reflections
              <br />
              5. Uploading HDRI works with .hdr
              <br />
              6. Toggle switches between studio and HDRI
            </div>
          </div>

          <div style={{ ...panelStyle, marginTop: 16 }}>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>Material controls</div>
            {materialEntries.length === 0 ? (
              <div style={{ fontSize: 13, color: "rgba(0,0,0,0.55)" }}>
                Load a GLB to show material controls.
              </div>
            ) : (
              materialEntries.map((entry) => (
                <div key={entry.id} style={{ marginBottom: 16, borderBottom: "1px solid rgba(0,0,0,0.08)", paddingBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
                    <span>{entry.name}</span>
                    <span style={{ color: "rgba(0,0,0,0.55)" }}>{entry.id.slice(0, 6)}</span>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
                    <label style={{ fontSize: 12 }}>Base</label>
                    <input
                      type="color"
                      value={entry.color}
                      onChange={(e) => updateMaterialProperty(entry.id, "color", e.target.value)}
                      style={{ width: 32, height: 24, border: 0, padding: 0, background: "none" }}
                    />
                    <label style={{ fontSize: 12 }}>Emissive</label>
                    <input
                      type="color"
                      value={entry.emissive}
                      onChange={(e) => updateMaterialProperty(entry.id, "emissive", e.target.value)}
                      style={{ width: 32, height: 24, border: 0, padding: 0, background: "none" }}
                    />
                  </div>
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 2 }}>
                      <span>Metalness</span>
                      <span>{entry.metalness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={entry.metalness}
                      onChange={(e) => updateMaterialProperty(entry.id, "metalness", Number(e.target.value))}
                      style={{ width: "100%" }}
                    />
                  </div>
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 2 }}>
                      <span>Roughness</span>
                      <span>{entry.roughness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={entry.roughness}
                      onChange={(e) => updateMaterialProperty(entry.id, "roughness", Number(e.target.value))}
                      style={{ width: "100%" }}
                    />
                  </div>
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 2 }}>
                      <span>Env map</span>
                      <span>{entry.envMapIntensity.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={3}
                      step={0.01}
                      value={entry.envMapIntensity}
                      onChange={(e) => updateMaterialProperty(entry.id, "envMapIntensity", Number(e.target.value))}
                      style={{ width: "100%" }}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 12 }}>
                    <label>
                      <input
                        type="checkbox"
                        checked={entry.visible}
                        onChange={(e) => updateMaterialProperty(entry.id, "visible", e.target.checked)}
                      />
                      <span style={{ marginLeft: 4 }}>Visible</span>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={entry.transparent}
                        onChange={(e) => updateMaterialProperty(entry.id, "transparent", e.target.checked)}
                      />
                      <span style={{ marginLeft: 4 }}>Transparent</span>
                    </label>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Range({ label, value, min, max, step, setValue }: RangeProps) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
        <span>{label}</span>
        <span>{value.toFixed(2)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => setValue(Number(e.target.value))}
        style={{ width: "100%" }}
      />
    </div>
  );
}
