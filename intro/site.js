const $ = (id) => document.getElementById(id);
const canvas = $("molecule"),
  ctx = canvas.getContext("2d");
const palettes = {
  C: ["#a1adbf", "#4c596d", "#232e43", "#10182b"],
  H: ["#fff", "#fcfdff", "#d8e1f2", "#97a9c6"],
  N: ["#8ebcff", "#3977ff", "#1741c6", "#081c7a"],
  O: ["#ffa699", "#ff5147", "#d8232b", "#941221"],
  Si: ["#b7fff6", "#4ccacd", "#1991a0", "#045469"],
};
function ball(c, { x, y, r, element }) {
  const colors = palettes[element];
  const g = c.createRadialGradient(x - r * 0.36, y - r * 0.46, 0, x, y, r);
  [0, 0.36, 0.79, 1].forEach((p, i) => g.addColorStop(p, colors[i]));
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  const spec = c.createRadialGradient(
    x - r * 0.35,
    y - r * 0.51,
    0,
    x - r * 0.35,
    y - r * 0.51,
    r * 0.35,
  );
  spec.addColorStop(0, "#ffffffbf");
  spec.addColorStop(0.45, "#ffffff38");
  spec.addColorStop(1, "#ffffff00");
  c.fillStyle = spec;
  c.fill();
  const rim = c.createRadialGradient(x, y, r * 0.82, x, y, r);
  rim.addColorStop(0, "#ffffff00");
  rim.addColorStop(1, "#d2e6ff44");
  c.fillStyle = rim;
  c.fill();
}
function bond(c, a, b, r, light) {
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  if (!d) return;
  c.save();
  c.translate(a.x, a.y);
  c.rotate(Math.atan2(b.y - a.y, b.x - a.x));
  const g = c.createLinearGradient(0, -r, 0, r);
  const colors = light
    ? ["#589bac", "#cffdfa", "#a5d1d7", "#5f99a4"]
    : ["#899ab4", "#f6fbff", "#bac7db", "#637590"];
  [0, 0.28, 0.62, 1].forEach((p, i) => g.addColorStop(p, colors[i]));
  c.fillStyle = g;
  c.fillRect(0, -r, d, 2 * r);
  const shadow = c.createLinearGradient(0, 0, d, 0);
  [0, 0.5, 1].forEach((p, i) =>
    shadow.addColorStop(p, i === 1 ? "#1e305100" : "#1e3051c0"),
  );
  c.fillStyle = shadow;
  c.fillRect(0, -r, d, 2 * r);
  c.restore();
}
function render(c, atoms, bonds, width, light = false) {
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  // Hide rod ends beneath both atoms, retaining depth order at crossings.
  const shapes = atoms.map((a) => ({ depth: a.z, paint: () => ball(c, a) }));
  for (const [i, j] of bonds) {
    const a = atoms[i],
      b = atoms[j];
    shapes.push({
      depth: Math.min(a.z, b.z) - 0.01,
      paint: () => bond(c, a, b, width, light),
    });
  }
  shapes.sort((a, b) => a.depth - b.depth).forEach((s) => s.paint());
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
  render(ctx, projected, bonds, zoom * 0.135 * fit);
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
  const { name, formula } = molecules[selected];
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
const [water, spectrum, lattice] = Array.from(
  document.querySelectorAll(".cards canvas"),
  (a) => a.getContext("2d"),
);
render(
  water,
  [
    { element: "H", x: 238, y: 202, z: -1, r: 48 },
    { element: "O", x: 381, y: 105, z: 0, r: 78 },
    { element: "H", x: 503, y: 214, z: 1, r: 53 },
  ],
  [
    [0, 1],
    [1, 2],
  ],
  23,
);
water.beginPath();
water.arc(381, 105, 113, 0.75, 2.52);
water.strokeStyle = "#5876a0";
water.lineWidth = 2;
water.setLineDash([6, 6]);
water.stroke();
water.font = "500 23px sans-serif";
water.fillStyle = "#445c84";
water.fillText("104.5°", 335, 252);
for (let i = 0; i < 3; i++) {
  spectrum.beginPath();
  for (let x = 0; x <= 760; x++) {
    const peak = (center, width) => Math.exp(-(((x - center) / width) ** 2));
    const y =
      243 -
      (150 * peak(215 + i * 69, 43 + i * 14) +
        92 * peak(355 + i * 55, 42) +
        188 * peak(495 + i * 34, 36 + i * 6) +
        43 * peak(122, 21)) *
        (1 - i * 0.13);
    spectrum.lineTo(x, y);
  }
  const g = spectrum.createLinearGradient(0, 50, 0, 254);
  g.addColorStop(0, ["#4d64ffad", "#9264ff85", "#cf63ed77"][i]);
  g.addColorStop(1, "#876cff05");
  spectrum.fillStyle = g;
  spectrum.fill();
  spectrum.lineWidth = 4;
  spectrum.strokeStyle = ["#5265ed", "#8855f3", "#c06cde"][i];
  spectrum.stroke();
}
const points = [],
  edges = [];
for (let x = 0; x < 4; x++)
  for (let y = 0; y < 3; y++)
    for (let z = 0; z < 2; z++) {
      const k = points.length;
      points.push({
        element: "Si",
        x: 380 + 86 * (x - 1.5) - 76 * (y - 1),
        y: 155 + 28 * (x - 1.5) + 36 * (y - 1) + 96 * (z - 0.5),
        z: x + y + z,
        r: 21,
      });
      if (x) edges.push([k - 6, k]);
      if (y) edges.push([k - 2, k]);
      if (z) edges.push([k - 1, k]);
    }
render(lattice, points, edges, 7, true);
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
    tab.closest(".cards") &&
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
      if (!initial) selectedTab.focus({ preventScroll: true });
      region.scrollIntoView({ block: "start", behavior: "instant" });
    } else if ((changed || initial) && id && $(id))
      $(id).scrollIntoView({ block: "start", behavior: "instant" });
    else if (!id && changed) window.scrollTo({ top: 0, behavior: "instant" });
  }
  updateNavigation();
}
addEventListener("hashchange", () => route());
route(true);

const tip = $("model-tip");
const facts = [
  "카페인의 파란 원자 네 개는 질소입니다.",
  "아스피린의 빨간 원자 네 개는 산소입니다.",
  "에탄올의 빨간 산소와 흰 수소가 –OH기를 이룹니다.",
];
function explain() {
  tip.textContent = facts[selected];
}
explain();
$("prev").addEventListener("click", explain);
$("nextModel").addEventListener("click", explain);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) stop();
}).observe(canvas);
if (!reduceMotion.matches) {
  canvas.animate(
    [
      { opacity: 0.45, transform: "translateY(9px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 550, easing: "ease-out" },
  );
}
