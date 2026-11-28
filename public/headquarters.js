import * as THREE from "./vendor/three.module.js";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { getEmployeeDepartment } from "./employee-departments.js";

const host = document.getElementById("headquarters3d");
const status = document.getElementById("hqStatus");

if (host) {
  try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#06101f");
    scene.fog = new THREE.Fog("#06101f", 24, 65);

    const camera = new THREE.PerspectiveCamera(
      45,
      host.clientWidth / Math.max(host.clientHeight, 1),
      0.1,
      200
    );
    camera.position.set(15, 12, 18);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "default"
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 8;
    controls.maxDistance = 36;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(0, 3.4, 0);

    scene.add(new THREE.HemisphereLight(0x9fdcff, 0x10172c, 2));

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(8, 16, 10);
    keyLight.castShadow = true;
    scene.add(keyLight);

    const blueLight = new THREE.PointLight(0x168bff, 28, 30);
    blueLight.position.set(-7, 5, 2);
    scene.add(blueLight);

    const cyanLight = new THREE.PointLight(0x00e5ff, 22, 26);
    cyanLight.position.set(6, 8, -5);
    scene.add(cyanLight);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100),
      new THREE.MeshStandardMaterial({
        color: 0x08162a,
        roughness: 0.8,
        metalness: 0.25
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.16;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(70, 70, 0x087ca5, 0x14334f);
    grid.position.y = -0.13;
    scene.add(grid);

    function box(w, h, d, x, y, z, color, material = {}) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.28,
          metalness: 0.55,
          ...material
        })
      );
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      return mesh;
    }

    // Headquarters foundation
    box(10, 0.5, 8, 0, 0.1, 0, 0x17344f, {
      emissive: 0x06385b,
      emissiveIntensity: 0.35
    });

    // Seven glass office floors
    const floorCount = 7;
    for (let i = 0; i < floorCount; i++) {
      const y = 0.65 + i * 1.05;

      box(8.4, 0.88, 6.4, 0, y, 0, 0x123957, {
        transparent: true,
        opacity: 0.86,
        emissive: 0x073c65,
        emissiveIntensity: 0.32
      });

      box(8.7, 0.07, 6.7, 0, y + 0.48, 0, 0x00cfff, {
        emissive: 0x00aaff,
        emissiveIntensity: 1.2,
        roughness: 0.25
      });

      // Glowing windows on front and back
      for (let j = 0; j < 6; j++) {
        const x = -3.25 + j * 1.3;
        box(0.72, 0.38, 0.035, x, y, 3.23, 0x45dfff, {
          emissive: 0x087dff,
          emissiveIntensity: 1.4,
          metalness: 0.2
        });
        box(0.72, 0.38, 0.035, x, y, -3.23, 0x45dfff, {
          emissive: 0x087dff,
          emissiveIntensity: 1.1,
          metalness: 0.2
        });
      }

      // Side windows
      for (let j = 0; j < 4; j++) {
        const z = -2.25 + j * 1.5;
        box(0.035, 0.38, 0.72, 4.23, y, z, 0x36c9ff, {
          emissive: 0x087dff,
          emissiveIntensity: 1.2
        });
        box(0.035, 0.38, 0.72, -4.23, y, z, 0x36c9ff, {
          emissive: 0x087dff,
          emissiveIntensity: 1.2
        });
      }
    }


    // HQ_DESK_STATIONS: compact desks and monitors on all seven floors
    for (let floor = 0; floor < floorCount; floor++) {
      const floorY = 0.65 + floor * 1.05;

      for (let desk = 0; desk < 3; desk++) {
        const x = -2.4 + desk * 2.4;
        const z = 0;

        // Desk surface and central support
        box(1.25, 0.08, 0.72, x, floorY - 0.22, z, 0x244d70, {
          emissive: 0x063b61,
          emissiveIntensity: 0.5,
          metalness: 0.45
        });

        box(0.08, 0.32, 0.08, x, floorY - 0.42, z, 0x547c9c, {
          metalness: 0.65
        });

        // Glowing workstation monitor
        box(0.48, 0.30, 0.045, x, floorY + 0.02, z - 0.20, 0x168bff, {
          emissive: 0x008cff,
          emissiveIntensity: 1.5,
          metalness: 0.25
        });

        box(0.07, 0.10, 0.07, x, floorY - 0.14, z - 0.20, 0x8eeaff, {
          emissive: 0x00aaff,
          emissiveIntensity: 0.8
        });
      }
    }

    // Roof and antenna
    box(9, 0.22, 7, 0, 8.05, 0, 0x214b70, {
      emissive: 0x07537a,
      emissiveIntensity: 0.7
    });

    const antenna = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.12, 1.5, 12),
      new THREE.MeshStandardMaterial({
        color: 0x8eeaff,
        emissive: 0x00aaff,
        emissiveIntensity: 1.7
      })
    );
    antenna.position.set(0, 8.9, 0);
    scene.add(antenna);

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x00ffff })
    );
    beacon.position.set(0, 9.7, 0);
    scene.add(beacon);

    // Employee markers for the loaded company profiles
    const markers = [];
    const markerGeometry = new THREE.SphereGeometry(0.13, 12, 12);
    const markerMaterial = new THREE.MeshStandardMaterial({
      color: 0x4af4ff,
      emissive: 0x00aaff,
      emissiveIntensity: 2.2,
      metalness: 0.35,
      roughness: 0.25
    });

    for (let i = 0; i < 552; i++) {
      const angle = (i / 552) * Math.PI * 2;
      const radius = 6.1 + (i % 3) * 0.3;
      const y = 0.7 + (i % 7) * 1.08;
      const marker = new THREE.Mesh(markerGeometry, markerMaterial);
      marker.position.set(
        Math.cos(angle) * radius,
        y,
        Math.sin(angle) * radius
      );
      scene.add(marker);
      markers.push({
        mesh: marker,
        baseY: y,
        phase: i * 0.37
      });
    }



    // HQ_FLOOR_FILTER_HANDLER
    const floorFilter = document.getElementById("hqFloorFilter");

    if (floorFilter) {
      floorFilter.addEventListener("change", () => {
        const selectedFloor = floorFilter.value;

        markers.forEach(({ mesh }) => {
          const hasEmployee = Boolean(mesh.userData.employee);
          mesh.visible = hasEmployee &&
            (selectedFloor === "all" ||
             String(mesh.userData.floor) === selectedFloor);
        });

        if (status) {
          const visibleCount = markers.filter(({ mesh }) => mesh.visible).length;
          status.textContent = "Floor filter · " + visibleCount + " employee markers visible";
        }
      });
    }

    // HQ_EMPLOYEE_CLICK_HANDLER
    const employeeById = new Map();
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    fetch("/api/employees/all")
      .then(response => {
        if (!response.ok) throw new Error("Employee API returned " + response.status);
        return response.json();
      })
      .then(data => {
        const employees = Array.isArray(data) ? data : data.employees;
        if (!Array.isArray(employees)) throw new Error("Employee data is not a list");

        employees.forEach(employee => {
          employeeById.set(Number(employee.id), employee);
        });

        markers.forEach((entry, index) => {
          const employee = employees[index];
          if (!employee) {
            entry.mesh.visible = false;
            return;
          }

          const info = getEmployeeDepartment(employee.name || "", employee.department || "");
          entry.mesh.userData.employee = employee;
          entry.mesh.userData.department = info.department;
          entry.mesh.userData.floor = info.floor;
          entry.mesh.material = entry.mesh.material.clone();
          entry.mesh.material.color.setHex(0x4af4ff);
        });

        if (status) {
          status.textContent = "3D scene loaded · " + employees.length + " employee markers";
        }
      })
      .catch(error => {
        console.error("Could not load employee details:", error);
        if (status) status.textContent = "3D loaded; employee data unavailable";
      });


    // Mobile-friendly employee marker tap handling
    let tapStart = null;

    renderer.domElement.addEventListener("pointerdown", event => {
      tapStart = { x: event.clientX, y: event.clientY };
    });

    renderer.domElement.addEventListener("pointerup", event => {
      if (!tapStart) return;

      const dx = event.clientX - tapStart.x;
      const dy = event.clientY - tapStart.y;
      tapStart = null;

      // Ignore camera drags; handle short taps only.
      if (Math.hypot(dx, dy) > 10) return;


      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const visibleMarkers = markers
        .map(entry => entry.mesh)
        .filter(mesh => mesh.visible);

      const hits = raycaster.intersectObjects(visibleMarkers, false);
      if (!hits.length) return;

      const employee = hits[0].object.userData.employee;
      if (!employee) return;

      const info = getEmployeeDepartment(employee.name || "", employee.department || "");
      const fields = {
        hqEmployeeName: employee.name || "Unnamed employee",
        hqEmployeeRole: "पद: " + (employee.mission || employee.role || "विशेष AI कर्मचारी"),
        hqEmployeeDepartment: "विभाग: " + info.department + " · फ्लोर " + (info.floor + 1),
        hqEmployeeId: "Employee ID: " + employee.id
      };

      for (const [id, value] of Object.entries(fields)) {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
      }
    });

    // Circular energy rings around the HQ
    const rings = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(7.4 + i * 1.2, 0.018, 6, 120),
        new THREE.MeshBasicMaterial({
          color: i % 2 ? 0x168bff : 0x00e5ff,
          transparent: true,
          opacity: 0.48
        })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.05 + i * 0.035;
      scene.add(ring);
      rings.push(ring);
    }

    let frame = 0;
    function animate() {
      requestAnimationFrame(animate);
      frame += 0.012;
      beacon.scale.setScalar(1 + Math.sin(frame * 2.4) * 0.16);

      markers.forEach(({ mesh, baseY, phase }) => {
        mesh.position.y = baseY + Math.sin(frame * 1.4 + phase) * 0.09;
      });

      rings.forEach((ring, i) => {
        ring.rotation.z = frame * (i % 2 ? -0.035 : 0.035);
      });

      controls.update();
      renderer.render(scene, camera);
    }

    function resize() {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    }

    window.addEventListener("resize", resize);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(resize).observe(host);
    }

    const resetButton = document.getElementById("hqReset");
    if (resetButton) {
      resetButton.addEventListener("click", () => {
        camera.position.set(15, 12, 18);
        controls.target.set(0, 3.4, 0);
        controls.update();
      });
    }

    animate();
  } catch (error) {
    console.error("Headquarters 3D error:", error);
    if (status) status.textContent = "3D error: " + error.message;
  }
}
