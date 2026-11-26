import { Fragment, useEffect, useRef, type CSSProperties } from "react";
import { assets } from "../config/assets";
import { content } from "../config/content";
import { motion, prefersReducedMotion, type HudRect, type HudTrack } from "../config/motion";
import { gsap, ScrollTrigger, clamp01, lerp, addIntro, INTRO_TITLE_OUT } from "../lib/gsap";

const cfg = motion.remember;
const seg = cfg.segments;
const intro = cfg.intro;
const hud = cfg.hud;
const hudText = content.remember.hud;
const hudFrame = hud.frame;
const HUD_COUNT = 3; // 01 MOTION TRACE · 02 PERIPHERAL MEMORY · 03 HUMAN PRESENCE
const headlineParts = content.ending.headlineParts;
const memoryLog = content.remember.memoryLog;
const memories = content.remember.memories;

// 스크롤 단계의 시작 지점(vh).
const T = (() => {
  // 진입: 카피 fade out 과 초침 소멸은 같은 지점(fadeStart)에서 시작한다.
  // 0 ~ titleVh: 딤 + 타이틀(S02·S03 공통 진입). 설명 카피는 타이틀이 걷힌 뒤 나타난다.
  const copyIn = intro.titleVh * INTRO_TITLE_OUT;
  const fadeStart = intro.titleVh + intro.holdVh;
  const moveStart = fadeStart + intro.fadeVh * intro.moveDelay; // 카피가 충분히 사라진 뒤
  const cardsStart = moveStart + intro.moveVh; // 시계가 중앙에 도착
  // 궤도는 시계가 중앙에 도착하고 이미지가 나타나기 시작한 뒤부터 움직인다(회전·확대 모두).
  const orbitStart = cardsStart + intro.cardsVh * intro.orbitDelay;
  const orbitEnd = orbitStart + seg.orbitVh;
  const videoStart = orbitStart + seg.orbitVh * cfg.video.fadeStart;
  const videoEnd = orbitStart + seg.orbitVh * cfg.video.fadeEnd;
  const hudStart = orbitEnd;
  const hudSteps = hudStart + cfg.hud.idleVh; // 이 지점부터 박스 1 → 2 → 3 활성
  const hudExit = hudSteps + HUD_COUNT * seg.hudVh;
  const copyStart = hudExit + seg.hudExitVh;
  const promise = copyStart + headlineParts.length * seg.copyVh;
  const total = promise + seg.promiseVh + seg.holdVh;
  return { copyIn, fadeStart, moveStart, cardsStart, orbitStart, orbitEnd, videoStart, videoEnd, hudStart, hudSteps, hudExit, copyStart, promise, total };
})();

const selectedIndex = Number(assets.remember.selectedMemoryId) - 1;
// 확대된 영상의 MEMORY LOG 날짜·시간 = 궤도 카드에 표시된 선택 기억의 날짜·시간
const selectedMemory = memories[selectedIndex];
const DEG = Math.PI / 180;
const STEP_DEG = 360 / assets.remember.images.length;
const CARD_ASPECT = 3 / 2; // .orbit-card 의 aspect-ratio
const CARD_LAYOUT_VW = 60; // .orbit-card 의 레이아웃 폭(scenes.css)
const smooth = (t: number) => t * t * (3 - 2 * t);

// ── 실시간 아날로그 시계(KST) ─────────────────────────────
// 시계침은 궤도 회전·스크롤과 완전히 독립. 매 프레임 시스템 시간(Date.now())에서
// 각도를 직접 계산하므로 오래 열어두어도 오차가 누적되지 않는다.
const KST_OFFSET_MS = 9 * 3600 * 1000; // Asia/Seoul: UTC+9, 서머타임 없음
const clockAngles = (nowMs: number) => {
  const t = (nowMs + KST_OFFSET_MS) % (12 * 3600 * 1000); // 12시간 주기 내 경과(ms)
  return {
    hour: (t / (12 * 3600 * 1000)) * 360, // 12시 = 0°, 시계 방향
    minute: ((t % 3600000) / 3600000) * 360,
    second: ((t % 60000) / 60000) * 360, // 밀리초까지 반영 → 부드러운 연속 회전
  };
};
// 12시 방향(-y)으로 향하는 바늘 경로. base = 시작 두께, tip = 끝 두께.
const taperPath = (len: number, base: number, tip: number, tail = 0) => {
  const b = base / 2;
  const p = tip / 2;
  return `M${-b} ${tail} L${-p} ${-len} L${p} ${-len} L${b} ${tail} Z`;
};

// ── S04 HUD 헬퍼 ─────────────────────────────────────────
// 트랙 샘플링: 영상 시간 → 박스. 키 사이를 단조 3차(Hermite) 보간해 0.5초 키마다 멈칫하지 않고,
// 루프 경계(마지막 키 = 첫 키)에서도 속도가 이어지도록 이웃 키를 순환 참조한다.
const sampleTrack = (k: HudTrack, now: number, out: number[]) => {
  const n = k.length - 1;
  const period = k[n][0];
  const t = ((now % period) + period) % period;
  let j = 0;
  while (j < n - 1 && t >= k[j + 1][0]) j++;
  const p1 = k[j];
  const p2 = k[j + 1];
  const p0 = j > 0 ? k[j - 1] : k[n - 1];
  const p3 = j + 2 <= n ? k[j + 2] : k[1];
  const t0 = j > 0 ? p0[0] : p0[0] - period;
  const t3 = j + 2 <= n ? p3[0] : p3[0] + period;
  const dt = p2[0] - p1[0] || 1;
  const u = clamp01((t - p1[0]) / dt);
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  for (let c = 1; c <= 4; c++) {
    const m1 = ((p2[c] - p0[c]) / (p2[0] - t0)) * dt;
    const m2 = ((p3[c] - p1[c]) / (t3 - p1[0])) * dt;
    // 구간 양 끝 값 범위를 넘지 않게(정지 구간에서 튀지 않도록) 클램프
    const lo = Math.min(p1[c], p2[c]);
    const hi = Math.max(p1[c], p2[c]);
    const v = h00 * p1[c] + h10 * m1 + h01 * p2[c] + h11 * m2;
    out[c - 1] = v < lo ? lo : v > hi ? hi : v;
  }
  return out;
};

// 직각 브래킷 네 모서리(좌상·우상·우하·좌하) 경로
const cornerPaths = (l: number, t: number, r: number, b: number, a: number) => [
  `M${l} ${t + a}V${t}H${l + a}`,
  `M${r - a} ${t}H${r}V${t + a}`,
  `M${r} ${b - a}V${b}H${r - a}`,
  `M${l + a} ${b}H${l}V${b - a}`,
];
const CORNER_KEYS = ["tl", "tr", "br", "bl"] as const;

// 레이블(sx, sy) ↔ 피사체(ex, ey) 연결선: 수직(또는 수평) 구간 + 45° 사선 하나로 꺾는다.
const elbow = (sx: number, sy: number, ex: number, ey: number) => {
  const dx = ex - sx;
  const dy = ey - sy;
  // 레이블에서 곧게 나간 뒤, 피사체 직전에서 45°로 꺾여 닿는다
  const vertical = Math.abs(dy) >= Math.abs(dx);
  const mx = vertical ? sx : ex - Math.sign(dx) * Math.abs(dy);
  const my = vertical ? ey - Math.sign(dy) * Math.abs(dx) : sy;
  // 선은 피사체 쪽에서 레이블 쪽으로 그려진다(그래픽 → 텍스트 순서)
  return `${ex.toFixed(1)},${ey.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)} ${sx.toFixed(1)},${sy.toFixed(1)}`;
};

// memory_09.webp 의 일부 영역만 보여 주는 CSS 크롭(새 이미지 파일 없음)
const stillSrc = assets.remember.images[Number(assets.remember.selectedMemoryId) - 1];
const thumbStyle = (r: HudRect): CSSProperties => ({
  backgroundImage: `url(${stillSrc})`,
  backgroundSize: `${((hud.still.w / r.w) * 100).toFixed(3)}% ${((hud.still.h / r.h) * 100).toFixed(3)}%`,
  backgroundPosition: `${((r.x / (hud.still.w - r.w)) * 100).toFixed(3)}% ${((r.y / (hud.still.h - r.h)) * 100).toFixed(3)}%`,
  aspectRatio: `${r.w} / ${r.h}`,
});

export function RememberEndingStage() {
  const sectionRef = useRef<HTMLElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const clockRef = useRef<SVGSVGElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const noteWhenRef = useRef<HTMLSpanElement>(null);
  const noteWhatRef = useRef<HTMLSpanElement>(null);
  const hourRef = useRef<SVGGElement>(null);
  const minuteRef = useRef<SVGGElement>(null);
  const secondRef = useRef<SVGGElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const vignetteRef = useRef<HTMLDivElement>(null);
  const hudLayerRef = useRef<HTMLDivElement>(null);
  const hudSvgRef = useRef<SVGSVGElement>(null);
  const wiresRef = useRef<SVGSVGElement>(null);
  const endingDimRef = useRef<HTMLDivElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const promiseRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const section = sectionRef.current!;
    const group = groupRef.current!;
    const clock = clockRef.current!;
    const hourHand = hourRef.current!;
    const minuteHand = minuteRef.current!;
    const secondHand = secondRef.current!;
    const hourPath = hourHand.querySelector("path")!;
    const minutePath = minuteHand.querySelector("path")!;
    const secondLine = secondHand.querySelector("line")!;
    const secondTail = secondHand.querySelector("rect")!;
    let clockLen = 0;
    const video = videoRef.current!;
    const cards = [...cardRefs.current] as HTMLDivElement[]; // 복사본: 언마운트 시 ref가 null로 비워져도 안전
    // ── S04 HUD ──────────────────────────────────────────
    // 등장 상태(스크롤 단계 → is-on 클래스)와 위치 추적(영상 시간 → 좌표)은 완전히 분리되어 있다.
    const hudLayer = hudLayerRef.current!;
    const hudSvg = hudSvgRef.current!;
    const wires = wiresRef.current!;
    const q = <E extends Element>(sel: string) => [...hudLayer.querySelectorAll<E>(sel)];
    const hudEls = Array.from({ length: HUD_COUNT }, (_, i) => q<HTMLElement | SVGElement>(`[data-hud="${i}"]`));
    const hudCards = Array.from({ length: HUD_COUNT }, (_, i) => hudLayer.querySelector<HTMLElement>(`.hud-card[data-hud="${i}"]`)!);
    const wireLines = Array.from({ length: HUD_COUNT }, (_, i) => wires.querySelector<SVGPolylineElement>(`[data-hud="${i}"] polyline`)!);
    const wireEnds = Array.from({ length: HUD_COUNT }, (_, i) => wires.querySelector<SVGCircleElement>(`[data-hud="${i}"] circle`)!);
    const handCorners = q<SVGPathElement>(".mt .hud-corner");
    const handCenter = hudLayer.querySelector<SVGGElement>(".mt-center")!;
    const faceCorners = q<SVGPathElement>(".hp .hud-corner");
    const phaseEls = q<HTMLElement | SVGElement>("[data-step]");
    const timecode = hudLayer.querySelector<HTMLElement>(".hud-tc")!;
    const hudOn = new Array<boolean>(HUD_COUNT).fill(false);
    const hand = [0, 0, 0, 0];
    const face = [0, 0, 0, 0];
    const mt = hud.motionTrace;
    const hp = hud.presence;
    let hudVisible = false;
    let phase = -1;
    let tcText = "";
    // 화면 ↔ 영상 좌표: object-fit: cover 와 같은 배율·오프셋
    let fs = 1;
    let fox = 0;
    let foy = 0;
    const cardBox = hudCards.map(() => ({ l: 0, t: 0, r: 0, b: 0 })); // 레이블 위치(레이어 기준 px)

    const o = cfg.orbit;
    const reduced = prefersReducedMotion();
    const tickSec = reduced ? motion.reduced.orbitTickSec : o.tickSec;
    const overshoot = reduced ? 0 : o.tickOvershoot;
    // 한 칸 이동의 이징: 빠르게 넘어가 살짝 지나쳤다가 멈춘다(초침).
    const tickEase = (u: number) =>
      1 + (overshoot + 1) * Math.pow(u - 1, 3) + overshoot * Math.pow(u - 1, 2);

    // 스크롤(타임라인 스크럽)이 제어하는 상태. 회전각은 여기에 없다.
    const st = {
      grow: 0, // 궤도 구간 진행률 0~1 → 카드 크기·겹침·퇴장만 결정
      video: 0, // 원본 영상 노출 0~1
      videoScale: cfg.video.startScale as number,
      enter: 0, // 진입 시 시계 노출 0~1(카피와 동시)
      second: 1, // 초침 노출 1~0(카피 fade out 과 동시)
      clockMove: 0, // 시계 우측 → 중앙 0~1
      cards: 0, // 기억 이미지 노출 0~1(시계 중앙 도착 후)
    };
    // 시간이 제어하는 상태. 스크롤 진행률과 무관하게 일정 간격으로 한 칸씩 증가한다.
    const baseAngle = o.startAngleDeg - selectedIndex * STEP_DEG; // 09번이 startAngleDeg 에서 출발
    let ticks = 0; // 지금까지 째깍인 횟수
    let sinceTick: number = o.tickMoveSec; // 마지막 째깍 이후 경과(초). 처음엔 정지 상태
    let angle = baseAngle;
    let inView = false;

    // ── 우측 강조 구간 기록 라벨 ─────────────────────────────
    // 라벨 DOM 은 하나뿐이다. 활성 이미지 index 가 바뀌면 이전 텍스트를 페이드아웃한 뒤
    // 내용을 교체하고 새 이미지 옆에서 페이드인한다 → 두 이미지의 텍스트가 동시에 보이지 않는다.
    const note = noteRef.current!;
    const noteWhen = noteWhenRef.current!;
    const noteWhat = noteWhatRef.current!;
    const nc = o.label;
    note.style.setProperty("--note-ms", `${nc.fadeMs}ms`);
    let noteIdx = -1; // 현재 라벨에 들어 있는 텍스트의 이미지 index
    let noteOn = false; // 표시 클래스 적용 여부
    let noteHideAt = 0; // 페이드아웃이 끝나는 시각(performance.now)
    let noteW = 0;
    let noteH = 0;
    const gx = new Float32Array(cards.length);
    const gy = new Float32Array(cards.length);
    const gw = new Float32Array(cards.length);

    const setNote = (on: boolean) => {
      if (on === noteOn) return;
      noteOn = on;
      note.classList.toggle("is-visible", on);
      if (!on) noteHideAt = performance.now() + nc.fadeMs;
    };

    // target = 강조 구간에 있는 이미지 index(-1 = 없음). 매 렌더마다 호출.
    const syncNote = (target: number, vw: number, vh: number) => {
      if (target !== noteIdx) {
        if (noteOn) setNote(false);
        else if (performance.now() >= noteHideAt) {
          noteIdx = target;
          if (target >= 0) {
            const m = memories[target];
            noteWhen.textContent = `${m.date}  ${m.time}`;
            noteWhat.textContent = m.activity;
            noteW = note.offsetWidth;
            noteH = note.offsetHeight;
          }
        }
      }
      if (noteIdx < 0) return;
      if (target === noteIdx) setNote(true);

      // 위치: 해당 이미지의 오른쪽, 세로 중앙. 화면 밖으로 잘리면 이미지 아래(또는 위)로 보정.
      const w = gw[noteIdx];
      const h = w / CARD_ASPECT;
      const cxs = vw / 2 + gx[noteIdx];
      const cys = vh / 2 + gy[noteIdx];
      const m = nc.marginPx;
      let left = cxs + w / 2 + nc.gapPx;
      let top = cys - noteH / 2;
      if (left + noteW > vw - m) {
        left = cxs + w / 2 - noteW; // 이미지 오른쪽 끝에 맞춰 정렬
        top = cys + h / 2 + nc.gapPx;
        if (top + noteH > vh - m) top = cys - h / 2 - nc.gapPx - noteH;
      }
      left = Math.min(Math.max(left, m), vw - m - noteW);
      top = Math.min(Math.max(top, m), vh - m - noteH);
      note.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
    };

    const syncVideo = () => {
      video.style.opacity = String(st.video);
      video.style.transform = st.videoScale === 1 ? "" : `scale(${st.videoScale.toFixed(4)})`;
      video.style.visibility = st.video > 0 ? "visible" : "hidden";
      if (st.video > 0) {
        // 노출 시점부터 ENDING 끝까지 같은 인스턴스가 계속 재생된다(재시작·seek 없음).
        if (inView && video.paused) video.play().catch(() => {});
      } else if (!video.paused || video.currentTime !== 0) {
        // 영상이 전혀 보이지 않는 구간에서만 첫 화면으로 대기
        video.pause();
        video.currentTime = 0;
      }
      section.dataset.video = st.video > 0 ? "visible" : "hidden";
      group.style.visibility = st.video >= 1 ? "hidden" : "visible";
    };

    // HUD 등장 단계: 타임라인 위치(스크럽 반영)로부터 결정적으로 계산한다(자동 타이머 없음).
    //   STEP 01 → 01 / STEP 02 → 01+02 / STEP 03 → 01+02+03 / STEP 04(hudExit) → 모두 퇴장
    // 같은 스크롤 위치 = 같은 상태 → 역스크롤 시 03 → 02 → 01 순으로 정확히 복원된다.
    // 각 HUD 의 선 그리기·포인트·텍스트 시퀀스는 CSS transition 이 담당하고, 클래스 토글만 하므로
    // 빠른 왕복 스크롤에서도 요소가 중복 생성되지 않고 진행 중인 전환이 그대로 되돌아간다.
    const setHud = (i: number, on: boolean, delayMs: number) => {
      hudOn[i] = on;
      for (const el of hudEls[i]) {
        el.style.setProperty("--hud-delay", `${delayMs}ms`);
        el.classList.toggle("is-on", on);
      }
      hudCards[i].setAttribute("aria-hidden", on ? "false" : "true");
    };
    const syncHud = (time: number) => {
      hudVisible = time > T.hudStart && time < T.hudExit + seg.hudExitVh;
      const raw = Math.floor((time - T.hudSteps) / seg.hudVh) + 1;
      const count = time >= T.hudExit ? 0 : Math.min(HUD_COUNT, Math.max(0, raw));
      const turnOn: number[] = [];
      const turnOff: number[] = [];
      for (let i = 0; i < HUD_COUNT; i++) {
        const want = i < count;
        if (want !== hudOn[i]) (want ? turnOn : turnOff).push(i);
      }
      if (turnOn.length) renderHud(); // 등장 직전에 현재 영상 위치로 맞춰 둔다
      turnOn.forEach((i, k) => setHud(i, true, k * hud.staggerInMs)); // 01 → 02 → 03
      turnOff.reverse().forEach((i, k) => setHud(i, false, k * hud.staggerOutMs)); // 03 → 02 → 01
    };

    // 궤도 렌더: 위치 = 회전각(시간), 크기 = 궤도상 좌우 위치 × 스크롤 진행률.
    const renderOrbit = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const unit = vh / 100;

      // 스크롤 진행률 → 확대량(0~1)과 퇴장량(0~1)
      const growT = smooth(clamp01((st.grow - o.growStart) / (1 - o.growStart)));
      const exitT = smooth(clamp01((st.grow - o.exitStart) / (1 - o.exitStart)));

      // 좌/우 끝 카드의 폭. 배율이 일정하게 느껴지도록 지수 보간한다.
      const coverW = Math.max(vw, vh * CARD_ASPECT) * o.endCover;
      const wRight0 = o.startWidthVh.right * unit;
      const wLeft0 = o.startWidthVh.left * unit;
      const wRight = wRight0 * Math.pow(coverW / wRight0, growT);
      const wLeft = wLeft0 * Math.pow((o.endLeftWidthVh * unit) / wLeft0, growT);

      // 퇴장: 궤도가 커지면서 중심이 왼쪽으로 빠져 구조 전체가 화면 밖으로 벗어난다.
      const radius0 = o.radiusVh * unit;
      const radius = radius0 * lerp(1, o.endRadiusScale, exitT);
      const cx = -radius0 * o.endRadiusScale * o.endShift * exitT;
      const layoutW = (CARD_LAYOUT_VW * vw) / 100;

      // 지정 이미지(09): 궤도 위 현재 위치에서 화면 중앙·최전경으로 빠져나오는 정도(0~1)
      const selT = smooth(clamp01((st.grow - o.selectStart) / (o.selectEnd - o.selectStart)));
      // 09번이 영상과 같은 프레이밍으로 화면을 덮는 폭
      const selectW = Math.max(vw, vh * assets.remember.videoAspect);

      let focus = -1; // 우측 강조 구간에 들어온 이미지 index
      for (let i = 0; i < cards.length; i++) {
        const deg = angle + i * STEP_DEG;
        const rel = ((((deg % 360) + 540) % 360) - 180); // -180~180, 0 = 맨 오른쪽
        if (rel >= o.label.enterDeg && rel < o.label.exitDeg) focus = i;
        const theta = deg * DEG; // 화면 좌표(y 아래) 기준 → 시계 방향
        const right = (Math.cos(theta) + 1) / 2; // 0 = 맨 왼쪽, 1 = 맨 오른쪽
        let x = cx + radius * Math.cos(theta);
        let y = radius * Math.sin(theta);
        let w = lerp(wLeft, wRight, right);
        let z = 1 + Math.round(right * 1000); // 오른쪽일수록 앞
        const el = cards[i];
        if (i === selectedIndex) {
          if (selT > 0) {
            x = lerp(x, 0, selT);
            y = lerp(y, 0, selT);
            w = w * Math.pow(selectW / w, selT);
            z = 2000;
          }
          el.style.borderRadius = selT > 0 ? `${(0.9 * (1 - selT)).toFixed(3)}vw` : "";
        }
        // 카드 자체는 회전시키지 않는다(정방향 유지).
        el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${(w / layoutW).toFixed(5)})`;
        el.style.zIndex = String(z);
        gx[i] = x;
        gy[i] = y;
        gw[i] = w;
      }

      // 라벨은 궤도가 움직이는 동안(타이틀 퇴장 후 ~ 09번 선택 전), 강조 이미지가 아직 작을 때만.
      const labelOk =
        focus >= 0 && st.grow > 0.0005 && st.grow < o.selectStart && gw[focus] < vw * o.label.maxCardVw;
      syncNote(labelOk ? focus : -1, vw, vh);

      // 시계: 각도는 실제 시간(renderClock)이 결정. 여기서는 노출·위치만 제어한다.
      //   진입 fade in → 초침 소멸 → 우측에서 중앙으로 이동 → 확대 시작 시 사라짐
      clock.style.opacity = String(st.enter * clamp01(1 - growT * 6));
      secondHand.style.opacity = String(st.second);
      const clockX = ((intro.clockRightVw * vw) / 100) * (1 - st.clockMove);
      clock.style.transform = clockX ? `translate3d(${clockX.toFixed(2)}px, 0, 0)` : "";
      group.style.setProperty("--orbit-cards", st.cards.toFixed(4));

      section.dataset.grow = st.grow.toFixed(3);
    };

    // 바늘 형상: 기존 시계침 길이(초기 궤도 반지름 × handLength)를 기준으로 리사이즈 때만 갱신
    const layoutClock = () => {
      const len = (o.radiusVh * window.innerHeight) / 100 * o.handLength;
      if (len === clockLen) return;
      clockLen = len;
      hourPath.setAttribute("d", taperPath(len * 0.45, 4, 1.2, 4));
      minutePath.setAttribute("d", taperPath(len * 0.75, 2.5, 0.4, 5));
      secondLine.setAttribute("y2", (-len).toFixed(1));
      const tail = Math.max(14, len * 0.16); // 카운터웨이트(중심축 뒤)
      secondLine.setAttribute("y1", tail.toFixed(1));
      secondTail.setAttribute("y", (tail * 0.45).toFixed(1));
      secondTail.setAttribute("height", (tail * 0.55).toFixed(1));
    };

    // 실시간 각도 적용. 궤도 회전·스크롤 상태를 전혀 참조하지 않는다.
    const renderClock = () => {
      const a = clockAngles(Date.now());
      hourHand.setAttribute("transform", `rotate(${a.hour.toFixed(3)})`);
      minuteHand.setAttribute("transform", `rotate(${a.minute.toFixed(3)})`);
      secondHand.setAttribute("transform", `rotate(${a.second.toFixed(3)})`);
    };

    // HUD 레이아웃(리사이즈·레이블 크기 변화 시): cover 배율, 1px 선 두께, 레이블 위치
    const layoutHud = () => {
      const W = hudLayer.clientWidth;
      const H = hudLayer.clientHeight;
      if (!W || !H) return;
      fs = Math.max(W / hudFrame.w, H / hudFrame.h);
      fox = (W - hudFrame.w * fs) / 2;
      foy = (H - hudFrame.h * fs) / 2;
      // 영상 좌표 SVG 안에서도 선은 화면 기준 1px 로 유지
      hudSvg.style.setProperty("--px", `${(1 / fs).toFixed(4)}px`);
      wires.setAttribute("viewBox", `0 0 ${W} ${H}`);
      // 01 레이블은 영상 좌표(손 오른쪽 아래 안경알 위)에 고정
      hudCards[0].style.left = `${(fox + mt.label.x * fs).toFixed(1)}px`;
      hudCards[0].style.top = `${(foy + mt.label.y * fs).toFixed(1)}px`;
      const base = hudLayer.getBoundingClientRect();
      hudCards.forEach((card, i) => {
        const r = card.getBoundingClientRect();
        cardBox[i] = { l: r.left - base.left, t: r.top - base.top, r: r.right - base.left, b: r.bottom - base.top };
      });
      renderHud();
    };
    const sx = (x: number) => fox + x * fs;
    const sy = (y: number) => foy + y * fs;
    const setWire = (i: number, sxp: number, syp: number, ex: number, ey: number) => {
      wireLines[i].setAttribute("points", elbow(sxp, syp, ex, ey));
      wireEnds[i].setAttribute("cx", ex.toFixed(1));
      wireEnds[i].setAttribute("cy", ey.toFixed(1));
    };

    // HUD 위치 추적: 영상 재생 시간 → 트랙 보간. 스크롤과 무관하게 영상 루프에 맞춰 움직인다.
    const renderHud = () => {
      const now = video.currentTime;
      // 01 — 손 브래킷 + 중심 표식 + 현재 동작 단계
      sampleTrack(mt.track, now, hand);
      const [hl, ht, hr, hb] = hand;
      cornerPaths(hl, ht, hr, hb, mt.arm).forEach((d, i) => handCorners[i].setAttribute("d", d));
      handCenter.setAttribute("transform", `translate(${((hl + hr) / 2).toFixed(1)} ${((ht + hb) / 2).toFixed(1)})`);
      const tLoop = now % mt.track[mt.track.length - 1][0];
      let p = 0;
      for (const [at, step] of mt.phases) if (tLoop >= at) p = step;
      if (p !== phase) {
        phase = p;
        for (const el of phaseEls) el.classList.toggle("is-current", Number(el.dataset.step) === p);
      }
      const tc = `${hudText.motionTrace.timecode}${tLoop.toFixed(2).padStart(5, "0")}`;
      if (tc !== tcText) timecode.textContent = tcText = tc;
      // 03 — 얼굴 네 모서리 브래킷
      sampleTrack(hp.track, now, face);
      // 측정 박스를 중심 기준으로 hp.scale 만큼 축소(추적 움직임은 그대로)
      const fcx = (face[0] + face[2]) / 2;
      const fcy = (face[1] + face[3]) / 2;
      const fhw = ((face[2] - face[0]) / 2) * hp.scale;
      const fhh = ((face[3] - face[1]) / 2) * hp.scale;
      const [fl, ft, fr, fb] = [fcx - fhw, fcy - fhh, fcx + fhw, fcy + fhh];
      cornerPaths(fl, ft, fr, fb, hp.arm).forEach((d, i) => faceCorners[i].setAttribute("d", d));
      // 연결선(화면 좌표): 레이블 모서리 → 피사체 브래킷
      const c0 = cardBox[0];
      const c1 = cardBox[1];
      const c2 = cardBox[2];
      // 01 은 레이블 왼쪽 위 → 손 브래킷 우하단
      setWire(0, c0.l, c0.t + 12, sx(hr), sy(hb));
      setWire(1, c1.l + 14, c1.t, sx(hud.peripheral.wireAt[0]), sy(hud.peripheral.wireAt[1]));
      setWire(2, c2.l, c2.t + 14, sx(fr), sy(ft));
    };

    // 자동 회전: 프레임 시간만으로 째깍임을 진행한다. 궤도가 보이는 동안만 다시 그린다.
    const tick = (_time: number, deltaMs: number) => {
      sinceTick += Math.min(deltaMs, 100) / 1000;
      // 타이틀이 완전히 사라지기 전(궤도 진행 0)에는 움직이지 않는다.
      const running = inView && st.grow > 0.0005;
      // 09번 선택 구간: 09번이 맨 오른쪽(전경 자리)에 도착하면 그 자리에서 멈춘다.
      const selecting = st.grow >= o.selectStart;
      const selectedDeg = (((o.startAngleDeg + ticks * o.tickDeg) % 360) + 360) % 360;
      const settled = selecting && (selectedDeg < 0.5 || selectedDeg > 359.5);
      const interval = selecting ? Math.min(tickSec, o.catchUpTickSec) : tickSec;
      if (running && !settled && sinceTick >= interval) {
        ticks++;
        sinceTick = 0;
      }
      const move = tickEase(clamp01(sinceTick / o.tickMoveSec));
      angle = baseAngle + (ticks - 1 + move) * o.tickDeg;
      if (inView && st.video < 1) {
        renderOrbit();
        renderClock();
      }
      if (inView && hudVisible) renderHud();
    };

    const onResize = () => {
      layoutClock();
      renderOrbit();
      renderClock();
      layoutHud();
    };
    // 레이블 크기 변화(웹폰트 로드 등)에도 연결선 시작점을 다시 잡는다
    const hudResize = new ResizeObserver(() => layoutHud());
    hudCards.forEach((card) => hudResize.observe(card));

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: "top top",
          end: "bottom bottom",
          scrub: motion.scrub.smooth,
          invalidateOnRefresh: true,
        },
        onUpdate: () => {
          syncVideo();
          syncHud(tl.time());
        },
      });

      // 1. 진입: 섹션이 들어오는 동안 시계가 딤 아래에서 fade in,
      //    딤 + 타이틀이 걷힌 뒤 설명 카피가 나타난다.
      const copy = copyRef.current!;
      addIntro(tl, titleRef.current, dimRef.current, 0, intro.titleVh);
      tl.fromTo(
        copy,
        { autoAlpha: 0 },
        { autoAlpha: 1, ease: "power1.out", duration: intro.titleVh - T.copyIn },
        T.copyIn,
      );
      gsap
        .timeline({
          scrollTrigger: {
            trigger: section,
            start: intro.enterStart,
            end: intro.enterEnd,
            scrub: motion.scrub.smooth,
          },
        })
        .fromTo(st, { enter: 0 }, { enter: 1, ease: "power1.out", duration: 1 }, 0);

      // 2. 초침 소멸 + 메인 카피 fade out(위로 살짝) — 정확히 같은 시작점·같은 길이
      tl.fromTo(
        st,
        { second: 1 },
        { second: 0, ease: "sine.inOut", duration: intro.fadeVh },
        T.fadeStart,
      );
      tl.fromTo(
        copy,
        { y: 0, opacity: 1 },
        { y: -intro.copyLiftPx, opacity: 0, ease: "sine.inOut", duration: intro.fadeVh, immediateRender: false },
        T.fadeStart,
      );

      // 3. 시계: 카피가 충분히 사라진 뒤 우측 → 중앙. 크기는 그대로, 위치만 이동
      tl.fromTo(
        st,
        { clockMove: 0 },
        { clockMove: 1, ease: "power2.inOut", duration: intro.moveVh },
        T.moveStart,
      );

      // 4. 중앙 도착 후 기억 이미지가 시계 주위로 나타나며 궤도 인터랙션으로 이어진다
      tl.fromTo(
        st,
        { cards: 0 },
        { cards: 1, ease: "power1.out", duration: intro.cardsVh },
        T.cardsStart,
      );

      // 2. 궤도 구간: 스크롤은 확대 진행률만 움직인다(회전과 무관).
      tl.to(st, { grow: 1, duration: seg.orbitVh }, T.orbitStart);

      // 3. 화면을 덮은 09번 위로 동일 구도의 원본 영상이 겹쳐지며 S04 궤도 종료
      tl.to(st, { video: 1, duration: T.videoEnd - T.videoStart }, T.videoStart);
      tl.to(
        st,
        { videoScale: 1, duration: T.orbitEnd - T.videoStart, ease: "power2.out" },
        T.videoStart,
      );

      // 5~7. HUD 레이어 + 주변부 디밍. 스크롤 단계마다 01 → 02 → 03 누적 등장(syncHud, onUpdate).
      tl.fromTo(
        vignetteRef.current,
        { opacity: 0 },
        { opacity: cfg.hud.vignette, duration: seg.hudVh * 0.6 },
        T.hudStart,
      );
      tl.fromTo(
        hudLayerRef.current,
        { autoAlpha: 0 },
        { autoAlpha: 1, duration: cfg.hud.enterVh, ease: "power1.out" },
        T.hudStart,
      );

      // 8. HUD·보조 효과 퇴장 → 원본 영상만
      tl.to(
        hudLayerRef.current,
        { autoAlpha: 0, duration: seg.hudExitVh * 0.7, ease: "power1.inOut" },
        T.hudExit + seg.hudExitVh * 0.1,
      );
      tl.to(
        vignetteRef.current,
        { opacity: 0, duration: seg.hudExitVh * 0.7, ease: "power1.inOut", immediateRender: false },
        T.hudExit + seg.hudExitVh * 0.1,
      );

      // 9~11. ENDING 문구 SEE. / LOOK AT. / WATCH.
      tl.fromTo(
        endingDimRef.current,
        { opacity: 0 },
        { opacity: cfg.ending.dim, duration: seg.copyVh },
        T.copyStart,
      );
      wordRefs.current.forEach((word, i) => {
        tl.fromTo(
          word,
          { autoAlpha: 0, y: cfg.ending.risePx },
          { autoAlpha: 1, y: 0, duration: seg.copyVh * 0.8, ease: "power2.out" },
          T.copyStart + i * seg.copyVh + seg.copyVh * 0.1,
        );
      });
      // 12. 브랜드 문구
      tl.fromTo(
        promiseRef.current,
        { autoAlpha: 0 },
        { autoAlpha: 1, duration: seg.promiseVh * 0.8, ease: "power1.out" },
        T.promise + seg.promiseVh * 0.1,
      );
      // 13. 유지 후 pin 해제 → 일반 스크롤로 제품 패널
      tl.set({}, {}, T.total);

      // 스테이지가 화면 밖이면 영상 일시정지(위치 유지), 돌아오면 이어서 재생
      const visibility = ScrollTrigger.create({
        trigger: section,
        start: "top bottom",
        end: "bottom top",
        onToggle: (self) => {
          inView = self.isActive;
          if (!inView) video.pause();
          else if (st.video > 0) video.play().catch(() => {});
        },
        onRefresh: (self) => {
          inView = self.isActive;
        },
      });
      inView = visibility.isActive;
    });

    onResize();
    syncVideo();
    gsap.ticker.add(tick);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      hudResize.disconnect();
      gsap.ticker.remove(tick);
      ctx.revert();
    };
  }, []);

  const { title, subtitle } = content.remember;
  const { body: introBody } = content.remember.intro;

  return (
    <section
      className="remember"
      data-scene="remember-ending"
      ref={sectionRef}
      style={{ height: `${100 + T.total}vh` }}
    >
      <div className="stage remember-stage">
        {/* S04 — 기억 이미지 궤도: 자동 회전 + 스크롤 확대 */}
        <div className="orbit" ref={groupRef}>
          {assets.remember.images.map((src, i) => (
            <div
              key={src}
              className="orbit-card"
              ref={(el) => {
                cardRefs.current[i] = el;
              }}
            >
              <img src={src} alt="" decoding="async" draggable={false} />
            </div>
          ))}
          {/* 실시간 아날로그 시계(KST). 카드와 형제 요소로, 카드 transform 을 상속하지 않는다. */}
          <svg className="orbit-clock" ref={clockRef} width="2" height="2" aria-hidden="true">
            <defs>
              <radialGradient id="orbit-clock-hub" cx="35%" cy="30%" r="75%">
                <stop offset="0%" stopColor="#F4F6F7" />
                <stop offset="100%" stopColor="#A9B1B6" />
              </radialGradient>
            </defs>
            <g className="clock-hour" ref={hourRef}>
              <path />
            </g>
            <g className="clock-minute" ref={minuteRef}>
              <path />
            </g>
            <g className="clock-second" ref={secondRef}>
              <line x1="0" y1="0" x2="0" y2="0" />
              <rect x="-1" y="0" width="2" height="0" rx="1" />
            </g>
            <circle className="clock-hub" r="4.5" />
            <circle className="clock-hub-core" r="1.5" />
          </svg>
          {/* 우측 강조 구간 이미지의 기록 정보(한 번에 하나). 위치·내용은 컴포넌트가 index 기준으로 제어 */}
          <div className="orbit-note" ref={noteRef} aria-hidden="true">
            <span className="orbit-note-when" ref={noteWhenRef} />
            <span className="orbit-note-what" ref={noteWhatRef} />
          </div>
        </div>

        {/* S02·S03과 같은 진입: 딤 + 타이틀 */}
        <div className="scene-dim" ref={dimRef} />
        <div className="scene-title scene-title--hero" ref={titleRef}>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>

        {/* S04 진입 설명(좌상단) — 타이틀이 걷힌 뒤 등장, 초침과 동시에 퇴장 */}
        <div className="remember-copy" ref={copyRef}>
          <p className="remember-copy-body">{introBody}</p>
        </div>

        {/* S04→S05 공유 원본 영상 — 단 하나의 <video> 인스턴스 */}
        <video
          className="remember-video"
          ref={videoRef}
          src={assets.remember.originalVideo}
          muted
          loop
          playsInline
          preload="auto"
          aria-label="안경을 집어 드는 순간의 기록 영상"
          tabIndex={-1}
        />

        {/* S04 — HUD: 영상 속 피사체를 감싸는 AI Bounding Box 3개 + MEMORY LOG */}
        <div className="hud-vignette" ref={vignetteRef} />
        <div
          className="hud-layer"
          ref={hudLayerRef}
          style={{ "--hud-ms": `${cfg.hud.transitionMs}ms` } as CSSProperties}
        >
          {/* 영상의 object-fit: cover 표시 영역과 정확히 같은 프레임(영상 픽셀 좌표계) —
              피사체에 붙는 그래픽(브래킷·궤적·점선 프레임)만 이곳에 그린다. */}
          <div className="hud-frame">
            <svg
              className="hud-svg"
              ref={hudSvgRef}
              viewBox={`0 0 ${hudFrame.w} ${hudFrame.h}`}
              aria-hidden="true"
            >
              <defs>
                {/* 점선은 dashoffset 으로 그릴 수 없으므로, 실선 마스크가 테두리를 따라 그려지며 드러낸다 */}
                <mask id="hud-pm-reveal" maskUnits="userSpaceOnUse" x="0" y="0" width={hudFrame.w} height={hudFrame.h}>
                  <rect
                    className="hud-reveal hx"
                    data-hud="1"
                    x={hud.peripheral.box.x}
                    y={hud.peripheral.box.y}
                    width={hud.peripheral.box.w}
                    height={hud.peripheral.box.h}
                    pathLength={1}
                  />
                </mask>
              </defs>

              {/* 01 — MOTION TRACE: 손 브래킷(영상 시간 추적) */}
              <g className="hud-g mt" data-hud="0">
                {CORNER_KEYS.map((k) => (
                  <path key={k} className={`hud-corner hud-corner--${k} hx`} />
                ))}
                <g className="mt-center">
                  <path className="hud-cross mt-cross hx" d="M-7 0H7M0 -7V7" />
                </g>
              </g>

              {/* 02 — PERIPHERAL MEMORY: 창문·꽃 점선 프레임 + 강조 모서리 + A·B·C 마커 */}
              <g className="hud-g pm" data-hud="1">
                <rect
                  className="pm-frame"
                  x={hud.peripheral.box.x}
                  y={hud.peripheral.box.y}
                  width={hud.peripheral.box.w}
                  height={hud.peripheral.box.h}
                  mask="url(#hud-pm-reveal)"
                />
                {(() => {
                  const b = hud.peripheral.box;
                  const [tl, , br] = cornerPaths(b.x, b.y, b.x + b.w, b.y + b.h, hud.peripheral.arm);
                  return (
                    <>
                      <path className="hud-corner hud-corner--tl pm-corner hx" d={tl} />
                      <path className="hud-corner hud-corner--br pm-corner hx" d={br} />
                    </>
                  );
                })()}
                {hud.peripheral.markers.map(([x, y], i) => (
                  <g key={i} transform={`translate(${x} ${y})`}>
                    <g className="pm-marker hx" style={{ "--k": i } as CSSProperties}>
                      <path className="hud-cross" d="M-8 0H8M0 -8V8" />
                      <text x="12" y="-10">
                        {hudText.peripheral.items[i].mark}
                      </text>
                    </g>
                  </g>
                ))}
              </g>

              {/* 03 — HUMAN PRESENCE: 얼굴 네 모서리 브래킷만(얼굴은 가리지 않는다) */}
              <g className="hud-g hp" data-hud="2">
                {CORNER_KEYS.map((k) => (
                  <path key={k} className={`hud-corner hud-corner--${k} hx`} />
                ))}
              </g>
            </svg>
          </div>

          {/* 레이블 → 피사체 연결선(화면 좌표). viewBox 는 레이어 크기로 갱신된다. */}
          <svg className="hud-wires" ref={wiresRef} aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <g key={i} className="hud-wire" data-hud={i}>
                <polyline className="hx" pathLength={1} />
                <circle className="hx" r="2" />
              </g>
            ))}
          </svg>

          {/* 01 — 손 오른쪽 아래(안경알 위) 레이블. 위치는 layoutHud 가 영상 좌표로 지정 */}
          <div className="hud-card hud-card--mt hx" data-hud="0" aria-hidden="true">
            <p className="hud-card-head hx">
              <b>{hudText.motionTrace.index}</b>
              <span className="hud-slash">/</span>
              {hudText.motionTrace.title}
              <span className="hud-tc" />
            </p>
            <i className="hud-rule hx" />
            <ol className="mt-steps">
              {hudText.motionTrace.steps.map((s, i) => (
                <Fragment key={s}>
                  {i > 0 && (
                    <li className="mt-arrow hx" style={{ "--k": i } as CSSProperties} aria-hidden="true">
                      →
                    </li>
                  )}
                  <li className="mt-step hx" data-step={i} style={{ "--k": i } as CSSProperties}>
                    <span>{s}</span>
                  </li>
                </Fragment>
              ))}
            </ol>
          </div>

          {/* 02 — 왼쪽 아래 레이블: memory_09 크롭 썸네일 + 보존된 주변 정보 */}
          <div
            className="hud-card hud-card--pm hx"
            data-hud="1"
            aria-hidden="true"
            style={{ left: `${hud.peripheral.label.leftVw}vw`, bottom: `${hud.peripheral.label.bottomVh}vh` }}
          >
            <p className="hud-card-head hx">
              <b>{hudText.peripheral.index}</b>
              <span className="hud-slash">/</span>
              {hudText.peripheral.title}
            </p>
            <i className="hud-rule hx" />
            <div className="hud-card-body">
              <i className="hud-thumb hx" style={thumbStyle(hud.peripheral.thumb)} />
              <dl className="pm-list">
                <dt className="hx" style={{ "--k": 0 } as CSSProperties}>
                  {hudText.peripheral.heading}
                </dt>
                {hudText.peripheral.items.map((item, i) => (
                  <dd key={item.mark} className="hx" style={{ "--k": i + 1 } as CSSProperties}>
                    <b>{item.mark}</b>
                    {item.text}
                  </dd>
                ))}
              </dl>
            </div>
          </div>

          {/* 오른쪽 위 열: MEMORY LOG(유지) 아래에 03 레이블이 쌓인다 → 서로 겹치지 않는다 */}
          <div
            className="hud-col-tr"
            style={{
              right: `${hud.memoryLog.insetVw}vw`,
              top: `${hud.memoryLog.insetVh}vh`,
            }}
          >
            <dl className="hud-log">
              <dt>
                {memoryLog.title} <b>{memoryLog.entry}</b>
              </dt>
              <dd>
                {selectedMemory.date}
                <span>{selectedMemory.time}</span>
              </dd>
            </dl>
            <div className="hud-card hud-card--hp hx" data-hud="2" aria-hidden="true">
              <p className="hud-card-head hx">
                <b>{hudText.presence.index}</b>
                <span className="hud-slash">/</span>
                {hudText.presence.title}
              </p>
              <i className="hud-rule hx" />
              <div className="hud-card-body">
                <i className="hud-thumb hx" style={thumbStyle(hud.presence.thumb)} />
                <dl className="hp-list">
                  {hudText.presence.rows.map((row, i) => (
                    <div key={row.key} className="hx" style={{ "--k": i } as CSSProperties}>
                      <dt>{row.key}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </div>

        {/* S05 — ENDING 문구 */}
        <div className="ending-dim" ref={endingDimRef} />
        <div className="ending-copy">
          <h2 className="ending-headline">
            {headlineParts.map((part, i) => (
              <span
                key={part}
                ref={(el) => {
                  wordRefs.current[i] = el;
                }}
              >
                {part}
              </span>
            ))}
          </h2>
          <p className="ending-promise" ref={promiseRef}>
            {content.ending.promise}
          </p>
        </div>
      </div>
    </section>
  );
}
