"use client";

import { useMemo, useState } from "react";
import { getPairFit, MIN_SHARED_POSSESSIONS } from "../lib/scoring";
import type { TimeoutChoice } from "../lib/timeout";
import type { ModelArtifact, RosterPlayer } from "../types/dashboard";
import PlayerAvatar from "./PlayerAvatar";

interface Props {
  analyze: () => TimeoutChoice[];
  initialChoice: string;
  model: ModelArtifact;
  roster: RosterPlayer[];
}

const corners = [[24, 18], [76, 18], [24, 82], [76, 82]] as const;

const formatFit = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1
});

export default function ChemistryWeb({ analyze, initialChoice, model, roster }: Props) {
  const choices = useMemo(analyze, [analyze]);
  const [choiceId, setChoiceId] = useState(initialChoice);
  const [playerId, setPlayerId] = useState("");
  const choice = choices.find(c => c.option.id === choiceId) ?? choices[0];
  const focus = choice?.additions.includes(playerId) ? playerId : choice?.additions[0];
  const center = roster.find(p => p.id === focus);
  const links = !choice || !focus ? [] : choice.lineup.filter(id => id !== focus).map(id => {
    const fit = getPairFit(model, focus, id);
    return { id, ...fit, limited: fit.pairPossessions < MIN_SHARED_POSSESSIONS };
  });

  return <section className="chem-web board-panel" aria-label="Player chemistry web">
    <header><h2>Player chemistry web</h2>
      <p>Pair fit is the estimated contribution to scoring margin per 100 possessions from playing together.</p>
    </header>
    {choice && focus ? <>
      <div className="chem-controls">
        <label>Shortlisted lineup
          <select value={choice.option.id} onChange={e => { setChoiceId(e.target.value); setPlayerId(""); }}>
            {choices.map((c, i) => <option key={c.option.id} value={c.option.id}>#{i+1} · {c.additions.join(" + ")}</option>)}
          </select>
        </label>
        {choice.additions.length > 1 && <label>Focus reserve
          <select value={focus} onChange={e => setPlayerId(e.target.value)}>
            {choice.additions.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>}
      </div>
      <div className="chem-court">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {links.map((link,i) => <line key={link.id} x1="50" y1="50" x2={corners[i]![0]} y2={corners[i]![1]}
            stroke={link.modeled ? (link.netPairPer100 >= 0 ? "#77d8e5" : "#ffb073") : "#98a5ba"}
            strokeWidth="2" strokeDasharray={link.limited ? "5 4" : undefined} vectorEffect="non-scaling-stroke"/>)}
        </svg>
        <div className="chem-node chem-center" style={{left:"50%",top:"50%"}}>
          {center && <PlayerAvatar team={center.team} name={center.name} nbaId={center.nbaId} size="sm"/>}
          <strong>{focus}</strong>
        </div>
        {links.map((link,i) => <div key={link.id} className="chem-node chem-mate"
          style={{left:corners[i]![0]+"%",top:corners[i]![1]+"%"}}>
          <strong>{link.id}</strong>
          {choice.additions.includes(link.id) && <small>Incoming together</small>}
          <b>{link.modeled ? formatFit.format(link.netPairPer100)+" /100" : "No pair estimate"}</b>
          <small>{link.pairPossessions.toLocaleString()} shared poss.</small>
        </div>)}
      </div>
      <p className="chem-legend"><span aria-hidden="true"/> Dashed links have fewer than {MIN_SHARED_POSSESSIONS} shared possessions.</p>
    </> : <p>No complete substitution available. Adjust the open positions or available bench on the lineup board.</p>}
  </section>;
}
