"use client";

import { useRef, useState, type PointerEvent } from "react";
import { ArrowDownUp, ArrowRight, GripVertical, Activity, ShieldPlus, Pause, Swords, Layers, Plus, RotateCcw, SlidersHorizontal, Users } from "lucide-react";
import type { Lineup5, RosterPlayer, SubstitutionEvaluationResult } from "../types/dashboard";

import { getTeamColors } from "../lib/teamColors";
import PlayerAvatar from "./PlayerAvatar";
import type { TimeoutChoice } from "../lib/timeout";

const positions = ["PG", "SG", "SF", "PF", "C"];
const spots = [[50, 75], [20, 54], [80, 54], [31, 23], [69, 23]];

function formatSigned(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
}

interface Props {
  team: string;
  opponent: string;
  score: number;
  opponentScore: number;
  period: number;
  clock: string;
  stage: string;
  historical: boolean;
  slots: Array<string | null>;
  bench: RosterPlayer[];
  roster: RosterPlayer[];
  injured: ReadonlySet<string>;
  opponentFive: Lineup5;
  opponentRoster: RosterPlayer[];
  onOpponentChange: (slot: number, id: string) => void;
  onBench: (slot: number) => void;
  onInjuryChange: (id: string) => void;
  onAnalyze: () => TimeoutChoice[];
  onApply: (lineup: Lineup5) => void;
  evaluation: SubstitutionEvaluationResult;
  onAssign: (player: string, slot: number) => void;
  onReset: () => void;
  onDetails: () => void;
  onSettings: (choiceId?: string) => void;
}

function CourtLines({ team }: { team: string }) {
  return (
    <svg className="floor-lines" viewBox="0 0 760 360" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="wood" x1="0" y1="0" x2="1" y2=".85">
          <stop stopColor="#665045"/><stop offset=".36" stopColor="#a2714f"/>
          <stop offset=".68" stopColor="#805940"/><stop offset="1" stopColor="#4f4446"/>
        </linearGradient>
        <linearGradient id="rim-light"><stop stopColor="#72ecf5"/><stop offset=".52" stopColor="#baa08b"/><stop offset="1" stopColor="#ff9a5c"/></linearGradient>
        <pattern id="boards" width="106" height="18" patternUnits="userSpaceOnUse" patternTransform="skewX(-15)">
          <rect width="106" height="9" fill="#f4c29a" opacity=".07"/>
          <path d="M0 0H106 M0 9H106 M26 0V9 M82 9V18" fill="none" stroke="#35292a" opacity=".45"/>
        </pattern>
      </defs>
      <g strokeLinejoin="round">
        <path d="M15 329H745V337L735 342H25L15 337Z" fill="#273343" stroke="#46546a"/>
        <path d="M108 16H652L745 329H15Z" fill="url(#wood)" stroke="url(#rim-light)" strokeWidth="3"/>
        <path d="M108 16H652L745 329H15Z" fill="url(#boards)"/>
        <path d="M324 23L315 127H445L436 23Z" fill="#39343b" opacity=".34"/>
        <text x="380" y="223" textAnchor="middle" fill="#f2dec3" opacity=".28" fontSize="38" fontWeight="900" fontStyle="italic" letterSpacing="4">{team}</text>
        <g fill="none" stroke="#ffe5c8" strokeWidth="1.8" opacity=".84">
          <path d="M122 23H638L723 319H37Z M324 23L315 127H445L436 23 M315 127A65 43 0 0 0 445 127 M150 24L134 88C122 239 635 239 626 88L610 24 M323 319Q380 255 437 319"/>
          <path d="M315 127A65 43 0 0 1 445 127" strokeDasharray="5 6"/>
        </g>
        <path d="M353 21H407" stroke="#dae4e8" strokeWidth="4"/>
        <ellipse cx="380" cy="33" rx="10" ry="5" fill="none" stroke="#ffac64" strokeWidth="3"/>
      </g>
    </svg>
  );
}

export default function CoachBoard(props: Props) {
  const { team, opponent, slots, bench, evaluation, injured } = props;
  const [selected, select] = useState<string | null>(null);
  const [emptyTarget, setEmptyTarget] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over?: string } | null>(null);
  const gesture = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [report, setReport] = useState<{
    evaluation: typeof evaluation; choices: TimeoutChoice[];
  } | null>(null);
  const choices = report?.evaluation === evaluation ? report.choices : null;
  const editable = slots.flatMap((id, i) => id === null ? [i] : []);
  const singleSwap = editable.length === 0;
  const needed = singleSwap ? 1 : editable.length;
  const manual = !slots.includes(null) ? evaluation.options.find(option => option.isManual) : undefined;
  const active = selected;
  const destination = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop;

  function clearSelection() {
    select(null);
    setEmptyTarget(null);
  }

  function transfer(id: string, to?: string) {
    if (!to) return;
    const from = slots.indexOf(id);
    if (to === "out") {
      if (!injured.has(id)) props.onInjuryChange(id);
    } else if (to === "bench") {
      if (injured.has(id)) props.onInjuryChange(id);
      else if (from >= 0) props.onBench(from);
    } else {
      const index = Number(to);
      if (injured.has(id)) return;
      props.onAssign(id, index);
    }
    clearSelection();
  }

  function dragHandlers(id: string) {
    return {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (!e.isPrimary || e.button !== 0) return;
        gesture.current = { x: e.clientX, y: e.clientY, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const start = gesture.current;
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const { clientX: x, clientY: y } = e;
        if (!start.moved && Math.hypot(x - start.x, y - start.y) < 6) return;
        start.moved = true;
        setDrag({ id, x, y, over: destination(x, y) });
      },
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        const start = gesture.current;
        if (!start || !e.isPrimary) return;
        if (start.moved || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 6) {
          suppressClick.current = true;
          transfer(id, destination(e.clientX, e.clientY));
        }
        gesture.current = null;
        setDrag(null);
      },
      onPointerCancel() { gesture.current = null; setDrag(null); },
    };
  }

  function portrait(id: string, size: "md" | "sm" = "md") {
    return <span className="face"><PlayerAvatar name={id} team={team} size={size}
      nbaId={props.roster.find(p => p.id === id)?.nbaId}/></span>;
  }

  function tapCourt(id: string | null, i: number) {
    if (active && active !== id) transfer(active, String(i));
    else if (id) {
      select(active === id ? null : id);
      setEmptyTarget(null);
    } else setEmptyTarget(emptyTarget === i ? null : i);
  }

  function tapBench(id: string) {
    const slot = active ? slots.indexOf(active) : -1;
    if (emptyTarget !== null || slot >= 0) transfer(id, String(emptyTarget ?? slot));
    else select(active === id ? null : id);
  }

  return (
    <div className="coach-board"
      onPointerDownCapture={() => { suppressClick.current = false; }}
      onClickCapture={event => {
        // A simulated click after a touch drop can land on the newly rendered return button.
        if (suppressClick.current && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
        }
        suppressClick.current = false;
      }}>
      <header className="game-heading">
        <div><div className="micro game-stage">{props.stage}<span>{props.historical ? "Historical replay" : "What-if scenario"}</span></div><h1>Timeout board</h1></div>
        <button className="quiet-button" onClick={() => props.onSettings()}><SlidersHorizontal size={16}/> Game tools</button>
      </header>
      <section aria-label="Paused game score" className="score-strip">
        <div className="score-team">
          <div className="team-name"><strong>{team}</strong><small>{getTeamColors(team).name}</small></div>
          <b className="points">{props.score}</b>
        </div>
        <div className="timeout-clock"><small><Pause size={11} fill="currentColor"/> Paused</small>
          <span className="game-clock">{props.period > 4 ? `OT${props.period - 4}` : `Q${props.period}`} <i/> {props.clock}</span>
        </div>
        <div className="score-team opposing-team">
          <b className="points">{props.opponentScore}</b>
          <div className="team-name"><strong>{opponent}</strong><small>{getTeamColors(opponent).name}</small></div>
        </div>
      </section>
      <div className="board-grid">
        <section className="board-panel court-panel">
          <div className="panel-heading"><h3><Layers/> On court</h3>
            <button className="text-action" onClick={() => { clearSelection(); props.onReset(); }}><RotateCcw size={14}/> Reset</button>
          </div>
          <div className="playing-floor">
            <CourtLines team={team}/>
            {slots.map((id, i) => {
              return <div key={i} data-drop={i} className={`court-token photo-token ${drag?.over === String(i) || emptyTarget === i || (id && active === id) ? "over" : ""}`}
                style={{left: spots[i]![0] + "%", top: spots[i]![1] + "%"}}>
                <button className="court-player"
                  aria-label={`${positions[i]}, ${id ?? "Open position"}`}
                  {...(id ? dragHandlers(id) : {})} onClick={() => tapCourt(id, i)}>
                  {id ? portrait(id) : <span className="empty-face"><Plus size={20}/></span>}
                  <b>{positions[i]}</b><span className="player-name">{id ?? "Open"}</span>
                </button>
              </div>;
            })}
          </div>
          <p className="board-hint" aria-live="polite"><ArrowDownUp size={16}/>
            {active ? `${active} selected. Choose a destination.` : emptyTarget !== null ? `Tap a reserve for ${positions[emptyTarget]}.` : "Drag a face to the bench or Out / injured. Analysis fills the open positions."}
          </p>
        </section>
        <section className="board-panel bench-panel">
          <div className={`reserve-area ${drag?.over === "bench" ? "zone-over" : ""}`} data-drop="bench">
            <div className="panel-heading"><div><h3><Users/> Bench</h3><p className="panel-subtitle">Available substitutions</p></div>
              {active && (slots.includes(active) || injured.has(active))
                ? <button className="zone-action" onClick={() => transfer(active, "bench")}>Move to bench</button>
                : <span className="bench-count">{bench.length} available</span>}
            </div>
            <div className="bench-list">
              {bench.map(p => <button key={p.id} className="bench-row" aria-pressed={active === p.id}
                {...dragHandlers(p.id)} onClick={() => tapBench(p.id)}>
                {portrait(p.id, "sm")}<span className="bench-player-name">{p.name}<small>{p.roleHint}</small></span><GripVertical size={16}/>
              </button>)}
              {!bench.length && <p className="reserve-empty">No available reserves</p>}
            </div>
          </div>
          <div data-drop="out" className={`injury-zone ${drag?.over === "out" ? "zone-over" : ""}`}>
            <div className="panel-heading"><div><h3><ShieldPlus/> Out / injured</h3><p className="panel-subtitle">Unavailable players</p></div>
              {active && !injured.has(active) ? <button className="zone-action" onClick={() => transfer(active,"out")}>Mark out</button>
                : <span className="bench-count">{injured.size} out</span>}
            </div>
            {!injured.size ? <p className="reserve-empty">Drop a player here to mark them out</p> :
              <div className="out-list">{[...injured].map(id => <button key={id} className="out-player"
                {...dragHandlers(id)} aria-label={`Return ${id} to bench`}
                onClick={() => transfer(id, "bench")}>
                {portrait(id, "sm")}<span>{id}<small>Return to bench</small></span>
              </button>)}</div>}
          </div>
        </section>
        <section className="opponent-editor" aria-label="Opponent five">
          <div className="opponent-editor-heading"><Swords size={16}/><span>Opponent five <b>{opponent}</b></span></div>
          <div className="opponent-editor-fields">{props.opponentFive.map((id, i) => <label key={i}>{positions[i]}
            <select value={id} onChange={e => props.onOpponentChange(i, e.target.value)}>
              <option value={id}>{id}</option>
              {props.opponentRoster.filter(p => !props.opponentFive.includes(p.id)).map(p =>
                <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>)}</div>
        </section>
      </div>
      <section className="timeout-analysis">
        <div className="analysis-header">
          <div><div className="micro analysis-label"><Activity size={14}/>Substitution analysis</div><h3>{needed === 1 ? "Find the best substitute" : `Find the best group of ${needed}`}</h3>
            <p>{singleSwap ? `Compare single swaps against ${opponent}.` :
              `Compare reserves for ${editable.map(i => positions[i]).join(" + ")} against ${opponent}.`}</p></div>
          <button className="analyze-button" onClick={() => {
            setReport({ evaluation, choices: props.onAnalyze() });
          }}>Run analysis <ArrowRight size={16}/></button>
        </div>
        {choices && <div aria-live="polite" className="rankings">
          {choices.length ? <>
            <p>Ranked by projected point differential per 100 possessions.</p>
            <ol>{choices.map(({ option, additions, lineup }, index) => <li key={option.id}>
              <b className="rank-number">{index + 1}</b>
              <div className="choice-photos">{additions.map(id => <span key={id}>{portrait(id,"sm")}</span>)}</div>
              <div className="choice-names"><strong>{additions.join(" + ")}</strong>
                <small>{slots.some(id => id && !lineup.includes(id)) && `For ${slots.filter(id => id && !lineup.includes(id)).join(" + ")} · `}
                  {option.evidenceStatus === "low_evidence" ? "Limited shared possessions" : option.noClearEdge ? "Within model uncertainty" : "Model projection"}</small></div>
              <div className={`substitution-advantage ${option.substitutionAdvantage < 0 ? "negative" : ""}`} aria-label={`Substitution Advantage ${formatSigned(option.substitutionAdvantage)} points per 100 possessions`}>
                <small>Advantage · pts/100</small>
                <b>{formatSigned(option.substitutionAdvantage)}</b>
              </div>
              <button className="quiet-button" aria-label={`Use ${additions.join(" and ")}`} onClick={() => { props.onApply(lineup); clearSelection(); }}>Use</button>
            </li>)}</ol>
          </> : <p>Too few available reserves. Return a player to the bench or fill a position.</p>}
        </div>}
        {manual && !choices && <p className="applied-read" aria-live="polite">
          Current five: {manual.substitutionAdvantage > 0 ? "+" : ""}{manual.substitutionAdvantage.toFixed(1)} projected points per 100 possessions vs. the timeout lineup.
          {manual.evidenceStatus === "low_evidence" ? " Limited shared possessions." : manual.noClearEdge ? " Within model uncertainty." : ""}
        </p>}
        <button className="analysis-detail" onClick={props.onDetails}>Current lineup breakdown <ArrowRight size={14}/></button>
      </section>
      {drag && <div className="drag-tag drag-face" style={{left:drag.x,top:drag.y}}>{portrait(drag.id,"sm")}{drag.id}</div>}
    </div>
  );
}
