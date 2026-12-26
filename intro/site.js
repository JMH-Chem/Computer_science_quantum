const $ = (id) => document.getElementById(id);
const canvas = $("molecule"),
  ctx = canvas.getContext("2d");
// Reuse the same stippled plates at every orientation, including during a drag.
const inks = {
  C: ["탄소", "#3c413c", "#979b8f", "#171b19"],
  H: ["수소", "#fffefa", "#fffefa", "#c9c6bb"],
  N: ["질소", "#387793", "#8ebbc7", "#143c52"],
  O: ["산소", "#d84b28", "#ffa072", "#922814"],
};
const plates = new Map();
function engrave(element) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 240;
  const c = tile.getContext("2d");
  const [, mid, lit, dark] = inks[element];
  c.translate(120, 120);
  c.beginPath();
  c.arc(0, 0, 116, 0, 2 * Math.PI);
  const wash = c.createRadialGradient(-54, -65, 3, -26, -24, 145);
  wash.addColorStop(0, lit);
  wash.addColorStop(0.5, mid);
  wash.addColorStop(1, dark);
  c.fillStyle = wash;
  c.fill();
  c.strokeStyle = element === "H" ? "#696b61" : dark;
  c.lineWidth = element === "H" ? 5 : 3;
  c.stroke();
  c.clip();
  // A halftone screen following the light on the sphere.
  c.rotate(-0.43);
  for (let row = -18; row <= 18; row++) {
    for (let col = -16; col <= 16; col++) {
      const x = (col + (row % 2) / 2) * 9,
        y = row * 8;
      const z = Math.sqrt(Math.max(0, 116 ** 2 - x * x - y * y));
      const shade = 0.5 + (0.28 * x + 0.78 * y - 0.52 * z) / 232;
      c.beginPath();
      c.arc(
        x,
        y,
        Math.max(0, element === "H" ? shade - 0.27 : Math.abs(shade - 0.52)) *
          4.9,
        0,
        Math.PI * 2,
      );
      c.fillStyle = shade < 0.52 ? "#ffffee99" : "#111b19ad";
      c.fill();
    }
  }
  return tile;
}
let highlighted;
function ball(c, { x, y, r, element }) {
  if (!plates.has(element)) plates.set(element, engrave(element));
  c.drawImage(plates.get(element), x - r, y - r, r * 2, r * 2);
}
function bond(c, a, b, width) {
  c.beginPath();
  c.moveTo(a.x, a.y);
  c.lineTo(b.x, b.y);
  c.lineWidth = width * 2;
  c.strokeStyle = "#373b37";
  c.stroke();
  c.lineWidth = width * 1.24;
  c.strokeStyle = "#deded3";
  c.stroke();
}
function render(c, atoms, bonds, width) {
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  const shapes = atoms.map((a) => ({ depth: a.z, paint: () => ball(c, a) }));
  for (const [i, j] of bonds) {
    const a = atoms[i],
      b = atoms[j];
    shapes.push({
      depth: Math.min(a.z, b.z) - 0.01,
      paint: () => bond(c, a, b, width),
    });
  }
  shapes.sort((a, b) => a.depth - b.depth).forEach((s) => s.paint());
  if (c === ctx && highlighted) {
    c.fillStyle = "#f8f7f1c9";
    c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    for (const atom of atoms.filter((a) => a.element === highlighted)) {
      ball(c, atom);
      c.beginPath();
      c.arc(atom.x, atom.y, atom.r + 5, 0, Math.PI * 2);
      c.strokeStyle = "#252821";
      c.lineWidth = 2.5;
      c.stroke();
      c.fillStyle = highlighted === "H" ? "#242721" : "#fff";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = "bold " + atom.r + "px sans-serif";
      c.fillText(highlighted, atom.x, atom.y + 2);
    }
  }
}

function legend(atoms) {
  highlighted = undefined;
  const list = $("legend");
  const tip = $("model-tip");
  const hint = "분자를 끌어 돌리거나 원소를 선택해 보세요.";
  tip.textContent = hint;
  list.replaceChildren();
  for (const [symbol, [label, color]] of Object.entries(inks)) {
    const count = atoms.filter(([key]) => key === symbol).length;
    if (!count) continue;
    const item = document.createElement("button");
    item.textContent = label;
    item.style.setProperty("--element", color);
    item.setAttribute("aria-label", label + " " + symbol + " " + count + "개");
    item.setAttribute("aria-pressed", "false");
    item.onclick = () => {
      highlighted = highlighted === symbol ? undefined : symbol;
      for (const other of list.children)
        other.setAttribute(
          "aria-pressed",
          String(other === item && !!highlighted),
        );
      tip.textContent = highlighted
        ? molecules[selected].name +
          " 분자에는 " +
          label +
          "(" +
          symbol +
          ") 원자가 " +
          count +
          "개 있습니다."
        : hint;
      draw();
    };
    list.append(item);
  }
}
let selected = 0,
  pitch,
  yaw,
  origin,
  frame,
  last;
function draw() {
  const { atoms, bonds } = molecules[selected],
    zoom = [118, 111, 198][selected];
  const projected = atoms.map(([element, x, y, z]) => {
    const u = x * Math.cos(yaw) + z * Math.sin(yaw),
      v = z * Math.cos(yaw) - x * Math.sin(yaw);
    const h = y * Math.cos(pitch) - v * Math.sin(pitch),
      depth = y * Math.sin(pitch) + v * Math.cos(pitch);
    const scale = zoom * (1 + 0.035 * depth);
    return {
      element,
      x: (u * 0.963 + h * 0.27) * scale,
      y: (h * 0.963 - u * 0.27) * scale,
      z: depth,
      r: (element === "H" ? 0.32 : 0.49) * scale,
    };
  });
  const bounds = (axis) => [
    Math.min(...projected.map((a) => a[axis] - a.r)),
    Math.max(...projected.map((a) => a[axis] + a.r)),
  ];
  const [left, right] = bounds("x"),
    [top, bottom] = bounds("y");
  const fit = Math.min(1, 1020 / (right - left), 757 / (bottom - top));
  for (const a of projected) {
    a.x = 540 + fit * (a.x - (left + right) / 2);
    a.y = 403 + fit * (a.y - (top + bottom) / 2);
    a.r *= fit;
  }
  render(ctx, projected, bonds, zoom * 0.061 * fit);
}
function stop() {
  cancelAnimationFrame(frame);
  last = null;
  $("rotate").setAttribute("aria-pressed", "false");
}
function show(index) {
  stop();
  selected = (index + molecules.length) % molecules.length;
  pitch = 0.63;
  yaw = 0.16;
  const { name, formula, atoms } = molecules[selected];
  $("figure").textContent = [selected + 1, molecules.length]
    .map((n) => String(n).padStart(2, "0"))
    .join(" / ");
  legend(atoms);
  const b = document.createElement("b");
  b.textContent = formula;
  $("name").replaceChildren(name + " ", b);
  canvas.setAttribute(
    "aria-label",
    name + " 분자 모형. 드래그하거나 방향키로 회전하고 Home 키로 초기화하세요.",
  );
  draw();
}
function spin(now) {
  if (last) yaw += Math.min(60, now - last) * 0.00052;
  last = now;
  draw();
  frame = requestAnimationFrame(spin);
}
$("rotate").onclick = () => {
  if ($("rotate").getAttribute("aria-pressed") === "true") return stop();
  $("rotate").setAttribute("aria-pressed", "true");
  frame = requestAnimationFrame(spin);
};
$("prev").onclick = () => show(selected - 1);
$("nextModel").onclick = () => show(selected + 1);
canvas.onpointerdown = (e) => {
  stop();
  canvas.setPointerCapture(e.pointerId);
  origin = e;
};
canvas.onpointermove = (e) => {
  if (!origin || origin.pointerId !== e.pointerId) return;
  yaw += (e.clientX - origin.clientX) * 0.01;
  pitch -= (e.clientY - origin.clientY) * 0.01;
  origin = e;
  draw();
};
canvas.onlostpointercapture = () => (origin = null);
canvas.onkeydown = (e) => {
  if (e.key === "Home") {
    e.preventDefault();
    show(selected);
    return;
  }
  const delta = {
    ArrowLeft: [-0.15, 0],
    ArrowRight: [0.15, 0],
    ArrowUp: [0, 0.15],
    ArrowDown: [0, -0.15],
  }[e.key];
  if (delta) {
    e.preventDefault();
    stop();
    yaw += delta[0];
    pitch += delta[1];
    draw();
  }
};
show(0);
// The water drawing uses the same angle as the reference in the browser lab.
const [water, spectrum, lattice] = Array.from(
  document.querySelectorAll(".topic canvas"),
  (a) => a.getContext("2d"),
);
const half = (104.5 * Math.PI) / 360;
const arm = 245;
const end = (side) => ({
  element: "H",
  x: 380 + side * arm * Math.sin(half),
  y: 131 + arm * Math.cos(half),
  r: 58,
  z: 1,
});
render(
  water,
  [end(-1), { element: "O", x: 380, y: 131, r: 109, z: 0 }, end(1)],
  [
    [0, 1],
    [1, 2],
  ],
  12,
);
water.beginPath();
water.arc(380, 131, 150, Math.PI / 2 - half, Math.PI / 2 + half);
water.strokeStyle = "#373b37";
water.lineWidth = 2;
water.setLineDash([9, 7]);
water.stroke();
water.fillStyle = "#373b37";
water.font = "34px monospace";
water.textAlign = "center";
water.fillText("104.5°", 380, 339);
for (let i = 0; i < 2; i++) {
  spectrum.beginPath();
  for (let x = 60; x <= 700; x++) {
    const peak = (center, width) => Math.exp(-(((x - center) / width) ** 2));
    const y =
      342 -
      (131 * peak(199 + 116 * i, 48) +
        245 * peak(317 + 131 * i, 30 + i * 24) +
        77 * peak(444 + 140 * i, 52));
    spectrum.lineTo(x, y);
  }
  spectrum.lineWidth = 5;
  spectrum.strokeStyle = ["#286781", "#b53c19"][i];
  spectrum.stroke();
}
// A diamond fragment, projected from the first two tetrahedral shells.
// Coordinates are in quarter-cell units. The second sublattice has reversed bonds.
const directions = [
  [1, 1, 1],
  [1, -1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
];
const sites = [[0, 0, 0], ...directions];
const edges = [];
directions.forEach((neighbor, i) => {
  edges.push([0, i + 1]);
  directions.forEach((offset, j) => {
    if (i === j) return;
    sites.push(neighbor.map((v, k) => v - offset[k]));
    edges.push([i + 1, sites.length - 1]);
  });
});
const carbons = sites.map(([x, y, z]) => {
  const u = x * Math.cos(0.57) - y * Math.sin(0.57);
  const v = x * Math.sin(0.57) + y * Math.cos(0.57);
  const depth = v * Math.cos(0.32) + z * Math.sin(0.32);
  return {
    element: "C",
    x: 380 + u * 79,
    y: 220 + (v * Math.sin(0.32) - z * Math.cos(0.32)) * 72,
    z: depth,
    r: 24 + depth * 2,
  };
});
render(lattice, carbons, edges, 7);
const menu = $("menu");
function toggle(open) {
  $("nav").classList.toggle("open", open);
  menu.setAttribute("aria-expanded", open);
  menu.setAttribute("aria-label", open ? "메뉴 닫기" : "메뉴 열기");
}
menu.onclick = () => toggle(!$("nav").classList.contains("open"));
$("nav").onclick = () => toggle(false);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("nav").classList.contains("open")) {
    toggle(false);
    menu.focus();
  }
});
// Page tabs are addressable with fragment links, including back/forward.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const lists = [...document.querySelectorAll('[role="tablist"]')];
const controls = lists.flatMap((list) => [
  ...list.querySelectorAll('[role="tab"]'),
]);
const panelFor = (tab) => $(tab.getAttribute("aria-controls"));
const shot = $("shot");
const imageBase = new URL(".", shot.href);
const initialTitle = document.title;
function activate(tab) {
  const list = tab.closest('[role="tablist"]');
  for (const item of list.querySelectorAll('[role="tab"]')) {
    const active = item === tab;
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
    panelFor(item).hidden = !active;
  }
  if (tab.dataset.image) {
    shot.href = new URL(tab.dataset.image + ".png", imageBase).href;
    shot.firstElementChild.src = shot.href;
    shot.firstElementChild.alt =
      tab.firstElementChild.textContent + " · Quantum Lab 설치판 화면";
  }
}

function chooseTab(tab, keyboard = false) {
  const panel = panelFor(tab);
  activate(tab);
  const target = "#" + panel.id;
  if (location.hash !== target) history.pushState(null, "", target);
  if (keyboard) tab.focus({ preventScroll: true });
  if (!keyboard && tab.dataset.image && matchMedia("(max-width:800px)").matches)
    shot.scrollIntoView({ block: "nearest" });
  if (
    !keyboard &&
    tab.closest(".subjects") &&
    panel.getBoundingClientRect().top > innerHeight * 0.73
  )
    panel.scrollIntoView({ block: "nearest" });
}

for (const list of lists) {
  const buttons = [...list.querySelectorAll('[role="tab"]')];
  buttons.forEach((tab, i) => {
    tab.addEventListener("click", () => chooseTab(tab));
    tab.addEventListener("keydown", (e) => {
      const vertical = list.getAttribute("aria-orientation") === "vertical";
      let next;
      if (e.key === "Home") next = 0;
      else if (e.key === "End") next = buttons.length - 1;
      else if (e.key === "ArrowRight" || (vertical && e.key === "ArrowDown"))
        next = (i + 1) % buttons.length;
      else if (e.key === "ArrowLeft" || (vertical && e.key === "ArrowUp"))
        next = (i + buttons.length - 1) % buttons.length;
      if (next === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      chooseTab(buttons[next], true);
    });
  });
}

const large = $("large-shot");
shot.addEventListener("click", (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !large.showModal)
    return;
  e.preventDefault();
  const img = large.querySelector("img");
  img.src = shot.href;
  img.alt = shot.firstElementChild.alt;
  large.querySelector("strong").textContent = img.alt;
  large.showModal();
});
large.querySelector("button").onclick = () => large.close();
large.onclick = (e) => {
  if (e.target === large) large.close();
};

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const block = button.parentElement.querySelector("code");
    try {
      await navigator.clipboard.writeText(block.textContent);
      button.textContent = "복사 완료";
      $("copy-status").textContent = "명령을 복사했습니다.";
      window.setTimeout(() => {
        button.textContent = "복사";
      }, 2000);
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(block);
      selection.removeAllRanges();
      selection.addRange(range);
      $("copy-status").textContent =
        "자동 복사가 차단되어 명령을 선택했습니다. 기기의 복사 기능을 사용하세요.";
    }
  });
}

// The public root remains the downloadable, self-contained lab. Load it
// on demand on the same origin and let it size itself without nested scrolling.
const topics = ["hydrogen", "molecule", "spectrum"];
const lab = $("try");
let calculator;
let fitLab;
function syncLabLink() {
  const topic = calculator.contentWindow.location.hash.slice(1);
  if (!topics.includes(topic)) return;
  $("separate").href = "../index.html#" + topic;
  if (!lab.hidden && location.hash !== "#try-" + topic)
    history.replaceState(null, "", "#try-" + topic);
}
function launch(topic) {
  const requested = topics.includes(topic) ? topic : "";
  if (calculator) {
    if (
      requested &&
      calculator.contentWindow.location.hash !== "#" + requested
    ) {
      const inner =
        calculator.contentDocument.querySelectorAll('[role="tab"]')[
          topics.indexOf(requested)
        ];
      if (inner) inner.click();
      else calculator.src = "../index.html?embed=1#" + requested;
    } else syncLabLink();
    return;
  }
  calculator = document.createElement("iframe");
  calculator.title = "브라우저 계산화학 실험실";
  calculator.src = "../index.html?embed=1#" + (requested || "hydrogen");
  calculator.onload = () => {
    const win = calculator.contentWindow;
    const doc = calculator.contentDocument;
    // Some browsers report the initial empty frame. The real document can
    // also finish loading before React commits the first calculator panel.
    if (doc?.URL === "about:blank") return;
    if (!doc?.body?.classList.contains("standalone-guide")) {
      $("calculator").replaceChildren(
        "체험을 불러오지 못했습니다. 위의 ‘기본값으로 새 탭 열기’를 눌러 주세요.",
      );
      calculator = undefined;
      return;
    }
    syncLabLink();
    win.addEventListener("hashchange", syncLabLink);
    fitLab?.disconnect();
    fitLab = new ResizeObserver(() => {
      if (!lab.hidden)
        calculator.style.height =
          Math.ceil(doc.body.getBoundingClientRect().height) + 1 + "px";
    });
    fitLab.observe(doc.body);
  };
  $("calculator").append(calculator);
}

const navigation = [...$("nav").querySelectorAll("a")];
function currentSection(id) {
  for (const a of navigation) {
    if (a.hash === "#" + id) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  }
}
function updateNavigation() {
  if (!lab.hidden) {
    currentSection("try");
    return;
  }
  const sections = ["features", "screens", "start", "checks"].filter(
    (id) => $(id).getBoundingClientRect().top <= innerHeight * 0.35,
  );
  currentSection(sections.at(-1));
}
let pendingUpdate = false;
addEventListener(
  "scroll",
  () => {
    if (pendingUpdate) return;
    pendingUpdate = true;
    requestAnimationFrame(() => {
      pendingUpdate = false;
      updateNavigation();
    });
  },
  { passive: true },
);

function route(initial = false) {
  const id = location.hash.slice(1);
  const showLab =
    id === "try" || id === "try-water" || topics.some((t) => id === "try-" + t);
  const changed = lab.hidden === showLab;
  $("tour").hidden = showLab;
  lab.hidden = !showLab;
  document.title = showLab ? "빠른 체험 · Quantum Lab" : initialTitle;
  if (showLab) {
    stop();
    if (id === "try-water") {
      // A fresh frame starts with water. A returning visitor may have a
      // different molecule, so keep that draft available in the lab.
      launch("molecule");
      calculator?.contentWindow.dispatchEvent(new Event("quantum-lab:water"));
    } else launch(id.slice(4));
    window.scrollTo({ top: 0, behavior: "instant" });
    if (!initial) $("try").querySelector("a").focus({ preventScroll: true });
  } else {
    const selectedTab = controls.find((t) => panelFor(t).id === id);
    if (selectedTab) {
      activate(selectedTab);
      const region = selectedTab.closest("section");
      const revealTab = () => {
        if (location.hash !== "#" + id) return;
        selectedTab.focus({ preventScroll: true });
        region.scrollIntoView({ block: "start", behavior: "instant" });
        updateNavigation();
      };
      // On a direct link, let native fragment navigation finish first.
      if (initial && document.readyState !== "complete")
        addEventListener("load", () => requestAnimationFrame(revealTab), {
          once: true,
        });
      else revealTab();
    } else if ((changed || initial) && id && $(id))
      $(id).scrollIntoView({ block: "start", behavior: "instant" });
    else if (!id && changed) window.scrollTo({ top: 0, behavior: "instant" });
  }
  updateNavigation();
}
addEventListener("hashchange", () => route());
route(true);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) stop();
}).observe(canvas);
