import React, { useMemo, useRef, useState, useEffect } from "react";

/**
 * CCNP 350-401 Study App (minimal version)
 * - Flashcards + MCQs
 * - Spaced repetition (SM-2-ish)
 * - Import/Export CSV or JSON
 * - Local storage (per device)
 *
 * CSV header: type,deck,question,answer,explanation,choices
 *  - type: flashcard | mcq
 *  - choices: for mcq only, semicolon-separated (include correct answer)
 */

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const todayMs = () => new Date().setHours(0, 0, 0, 0);
const LS_KEY = "ccnp_app_state_v1";

function loadState() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { return {}; }
}
function saveState(state) { localStorage.setItem(LS_KEY, JSON.stringify(state)); }

// SM-2-ish scheduler
function scheduleNext(srs, grade) {
  let { ease = 2.5, interval = 0, reps = 0 } = srs || {};
  const now = Date.now();
  if (grade === 0) return { ease: Math.max(1.3, ease - 0.2), interval: 0, reps: 0, due: now + 10 * 60 * 1000 };
  if (reps === 0) { interval = grade === 3 ? 2 : 1; reps = 1; }
  else if (reps === 1) { interval = grade === 3 ? 6 : 3; reps = 2; }
  else { ease = Math.max(1.3, ease + (grade - 2) * 0.1); interval = Math.round(interval * ease); }
  const due = todayMs() + interval * 86400000;
  return { ease, interval, reps, due };
}

export default function App() {
  const [decks, setDecks] = useState(() => loadState().decks || []);
  const [cards, setCards] = useState(() => loadState().cards || []);
  const [mode, setMode] = useState("study");            // study | manage | import
  const [activeDeck, setActiveDeck] = useState("all");
  const [studyType, setStudyType] = useState("mixed");  // mixed | flashcard | mcq
  const [shuffle, setShuffle] = useState(true);
  const [onlyDue, setOnlyDue] = useState(true);

  useEffect(() => { saveState({ decks, cards }); }, [decks, cards]);

  const deckOptions = useMemo(() => [{ id: "all", name: "All Decks" }, ...decks], [decks]);

  const filtered = useMemo(() => {
    let list = cards.filter(c => activeDeck === "all" ? true : c.deckId === activeDeck);
    if (studyType !== "mixed") list = list.filter(c => c.type === studyType);
    if (onlyDue) list = list.filter(c => (c.srs?.due || 0) <= Date.now());
    if (shuffle) list = [...list].sort(() => Math.random() - 0.5);
    return list;
  }, [cards, activeDeck, studyType, onlyDue, shuffle]);

  const dueCount = useMemo(() => cards.filter(c => (c.srs?.due || 0) <= Date.now()).length, [cards]);

  const [index, setIndex] = useState(0);
  const cur = filtered[index] || null;

  function addDeck(name) {
    const d = { id: uid(), name: (name || "").trim() || `Deck ${decks.length + 1}` };
    setDecks(prev => [...prev, d]);
  }

  function addCard(partial) {
    const c = {
      id: uid(),
      deckId: partial.deckId,
      type: partial.type || "flashcard",
      q: partial.q || "",
      a: partial.a || "",
      exp: partial.exp || "",
      choices: partial.choices || [],
      srs: { ease: 2.5, interval: 0, reps: 0, due: todayMs() },
      stats: { seen: 0, correct: 0 }
    };
    setCards(prev => [c, ...prev]);
  }

  function deleteCard(id) { setCards(prev => prev.filter(c => c.id !== id)); }
  function deleteDeck(id) {
    setDecks(prev => prev.filter(d => d.id !== id));
    setCards(prev => prev.filter(c => c.deckId !== id));
    if (activeDeck === id) setActiveDeck("all");
  }

  function gradeCard(card, grade) {
    const nextSrs = scheduleNext(card.srs || {}, grade);
    const nextStats = { seen: (card.stats?.seen || 0) + 1, correct: (card.stats?.correct || 0) + (grade >= 2 ? 1 : 0) };
    setCards(prev => prev.map(c => c.id === card.id ? { ...c, srs: nextSrs, stats: nextStats } : c));
    setIndex(i => Math.min(i + 1, Math.max(filtered.length - 2, 0)));
  }

  // ---------- import/export ----------
  function exportJSON() {
    const blob = new Blob([JSON.stringify({ decks, cards }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = "ccnp-study-data.json"; a.click(); URL.revokeObjectURL(url);
  }

  function exportCSV() {
    const rows = [
      ["type", "deck", "question", "answer", "explanation", "choices"],
      ...cards.map(c => [
        c.type,
        decks.find(d => d.id === c.deckId)?.name || "",
        escapeCSV(c.q),
        escapeCSV(c.a),
        escapeCSV(c.exp || ""),
        escapeCSV((c.choices || []).join(";"))
      ])
    ];
    const csv = rows.map(r => r.map(fieldCSV).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = "ccnp-study-data.csv"; a.click(); URL.revokeObjectURL(url);
  }
  const fieldCSV = (s) => /[",\n]/.test(s) ? `"${s.replaceAll('"','""')}"` : s;
  const escapeCSV = (s) => (s || "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");

  async function importJSON(file) {
    const text = await file.text(); const data = JSON.parse(text);
    if (data.decks && data.cards) {
      const nameToId = new Map(decks.map(d => [d.name, d.id]));
      const newDecks = [...decks];
      data.decks.forEach(d => { if (!nameToId.has(d.name)) { const nd = { id: uid(), name: d.name }; newDecks.push(nd); nameToId.set(d.name, nd.id); } });
      setDecks(newDecks);
      const mergedCards = data.cards.map(c => ({ ...c, id: uid(), deckId: nameToId.get(findDeckNameById(data.decks, c.deckId)) || newDecks[0]?.id || uid() }));
      setCards(prev => [...mergedCards, ...prev]);
    }
  }
  const findDeckNameById = (arr, id) => arr.find(d => d.id === id)?.name || "";

  async function importCSV(file) {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    const header = lines.shift()?.split(",").map(h => h.trim().toLowerCase());
    if (!header) return;
    const idx = {
      type: header.indexOf("type"),
      deck: header.indexOf("deck"),
      q: header.indexOf("question"),
      a: header.indexOf("answer"),
      exp: header.indexOf("explanation"),
      choices: header.indexOf("choices")
    };

	// Normalize deck names so tiny differences don't create new decks
    const normalizeDeckName = (s = "") =>
  s.replace(/\u2013|\u2014/g, "-")      // en/em dash -> hyphen
   .replace(/\s+/g, " ")                // collapse spaces
   .trim();

    const ensureDeck = (() => {
  // cache for this single import run
    const cache = new Map();
    return (rawName) => {
    const name = normalizeDeckName(rawName || `Deck ${decks.length + 1}`);
    if (cache.has(name)) return cache.get(name);

    // check existing decks once
    let hit = decks.find(d => normalizeDeckName(d.name) === name);
    if (hit) {
      cache.set(name, hit.id);
      return hit.id;
    }
    // create once, remember in cache so subsequent rows reuse it
    const d = { id: uid(), name };
    setDecks(prev => [...prev, d]);
    cache.set(name, d.id);
    return d.id;
  };
})();

    const parseCSVRow = (row) => {
      const out = []; let i = 0;
      while (i < row.length) {
        if (row[i] === '"') { let j = i + 1, cell = "";
          while (j < row.length) {
            if (row[j] === '"' && row[j+1] === '"') { cell += '"'; j += 2; continue; }
            if (row[j] === '"') { j++; break; }
            cell += row[j++]; }
          out.push(cell); if (row[j] === ',') j++; i = j;
        } else { let j = i; while (j < row.length && row[j] !== ',') j++; out.push(row.slice(i, j)); i = j + 1; }
      }
      return out;
    };
    const newCards = [];
    for (const raw of lines) {
      const cols = parseCSVRow(raw);
      const type = (cols[idx.type] || "flashcard").trim().toLowerCase();
      const deckName = (cols[idx.deck] || "General").trim();
      const q = (cols[idx.q] || "").trim();
      const a = (cols[idx.a] || "").trim();
      const exp = (cols[idx.exp] || "").trim();
      const choices = (cols[idx.choices] || "").split(";").map(s => s.trim()).filter(Boolean);
      const deckId = ensureDeck(deckName);
      newCards.push({ id: uid(), deckId, type, q, a, exp, choices, srs: { ease: 2.5, interval: 0, reps: 0, due: todayMs() }, stats: { seen: 0, correct: 0 } });
    }
    setCards(prev => [...newCards, ...prev]);
  }

  // file inputs for import
  const csvRef = useRef(null);
  const jsonRef = useRef(null);
  const restoreRef = useRef(null);

  return (
    <div style={{maxWidth: 900, margin: "0 auto", padding: 16}}>
      <header style={{display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8}}>
        <h1 style={{fontSize: 22, fontWeight: 700}}>CCNP 350-401 Study</h1>
        <div style={{display: "flex", gap: 8, flexWrap: "wrap"}}>
          <button onClick={exportJSON}>Backup</button>
          <input ref={restoreRef} type="file" accept=".json,application/json" style={{display:"none"}}
                 onChange={e=>{ const f=e.target.files?.[0]; if(f) importJSON(f); e.target.value=""; }}/>
          <button onClick={()=>restoreRef.current?.click()}>Restore</button>
          <button onClick={exportCSV}>Export CSV</button>
          <button onClick={exportJSON}>Export JSON</button>
          <input ref={csvRef} type="file" accept=".csv,text/csv" style={{display:"none"}}
                 onChange={e=>{ const f=e.target.files?.[0]; if(f) importCSV(f); e.target.value=""; }}/>
          <input ref={jsonRef} type="file" accept=".json,application/json" style={{display:"none"}}
                 onChange={e=>{ const f=e.target.files?.[0]; if(f) importJSON(f); e.target.value=""; }}/>
          <button onClick={()=>csvRef.current?.click()}>Import CSV</button>
          <button onClick={()=>jsonRef.current?.click()}>Import JSON</button>
        </div>
      </header>

      <div style={{display:"flex", gap:12, flexWrap:"wrap", marginTop: 8}}>
        <select value={activeDeck} onChange={e=>setActiveDeck(e.target.value)}>
          {deckOptions.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={studyType} onChange={e=>setStudyType(e.target.value)}>
          <option value="mixed">Mixed</option>
          <option value="flashcard">Flashcards</option>
          <option value="mcq">Multiple Choice</option>
        </select>
        <label><input type="checkbox" checked={onlyDue} onChange={e=>setOnlyDue(e.target.checked)} /> Only due</label>
        <label><input type="checkbox" checked={shuffle} onChange={e=>setShuffle(e.target.checked)} /> Shuffle</label>
        <span style={{padding:"4px 8px", border:"1px solid #ddd", borderRadius:6}}>Due: {dueCount}</span>
        <button onClick={()=>{ const name = prompt("Deck name?") || ""; addDeck(name); }}>New Deck</button>
      </div>

      <nav style={{display:"flex", gap:8, marginTop:12}}>
        <button onClick={()=>setMode("study")} disabled={mode==="study"}>Study</button>
        <button onClick={()=>setMode("manage")} disabled={mode==="manage"}>Manage</button>
        <button onClick={()=>setMode("import")} disabled={mode==="import"}>Add Content</button>
      </nav>

      <section style={{marginTop:12}}>
        {mode === "study" && (
          cur ? <StudyCard card={cur} onGrade={gradeCard}/> :
          <EmptyState title={filtered.length === 0 ? "No cards match your filters." : "You're all caught up!"}
                      subtitle={filtered.length === 0 ? "Switch decks or import questions." : "Nothing due right now."}/>
        )}

        {mode === "manage" && (
          <ManageView decks={decks} cards={cards} addCard={addCard} deleteCard={deleteCard} deleteDeck={deleteDeck}/>
        )}

        {mode === "import" && (<AddContentHelp/>)}
      </section>
    </div>
  );
}

function StudyCard({ card, onGrade }) {
  const [flipped, setFlipped] = useState(false);
  const [selected, setSelected] = useState(null); // track which choice was picked
  const isMCQ = card.type === "mcq" && card.choices && card.choices.length >= 2;

  useEffect(() => {
    setFlipped(false);
    setSelected(null);
  }, [card.id]);

  const baseBtn = {
    textAlign: "left",
    display: "block",
    width: "100%",
    padding: "10px 12px",
    marginBottom: 8,
    border: "1px solid #ddd",
    borderRadius: 8,
    background: "#fff",
    cursor: "pointer"
  };

  const renderMCQ = () => (
    <div style={{padding:12, borderTop:"1px solid #eee", background:"#fafafa"}}>
      {card.choices.map((choice, i) => {
        // decide styles after selection/reveal
        let style = { ...baseBtn };
        if (flipped) {
          if (choice === card.a) {
            style.outline = "2px solid #22c55e";   // ✅ green for correct
          } else if (selected === choice) {
            style.outline = "2px solid #ef4444";   // ❌ red for wrong selected
          } else {
            style.opacity = 0.6;                   // fade other wrongs
          }
        }

        return (
          <button
            key={i}
            style={style}
            onClick={() => {
              if (flipped) return; // prevent changing after reveal
              setSelected(choice);
              setFlipped(true);
            }}
          >
            {choice}
          </button>
        );
      })}
      {flipped && card.exp && (
        <p style={{fontSize:14, color:"#555", marginTop:8, whiteSpace:"pre-wrap"}}>{card.exp}</p>
      )}
    </div>
  );

  return (
    <div style={{border:"1px solid #ddd", borderRadius:12, overflow:"hidden", background:"#fff"}}>
      <div style={{padding:12}}>
        <div style={{fontSize:12, color:"#666", marginBottom:8}}>
          Due {new Date(card.srs?.due || Date.now()).toLocaleDateString()} · Seen {card.stats?.seen||0}
        </div>
        <div style={{fontSize:18, fontWeight:600, whiteSpace:"pre-wrap"}}>{card.q}</div>
      </div>

      {!isMCQ && (
        <div style={{padding:12, borderTop:"1px solid #eee", background:"#fafafa"}}>
          <button onClick={()=>setFlipped(v=>!v)} style={{width:"100%", marginBottom:8}}>
            {flipped ? "Hide Answer" : "Show Answer"}
          </button>
          {flipped && (
            <div style={{padding:12, border:"1px solid #eee", borderRadius:8, background:"#fff"}}>
              <div style={{fontWeight:500, whiteSpace:"pre-wrap"}}>{card.a}</div>
              {card.exp && <p style={{fontSize:14, color:"#555", marginTop:8, whiteSpace:"pre-wrap"}}>{card.exp}</p>}
            </div>
          )}
        </div>
      )}

      {isMCQ && renderMCQ()}

      <div style={{display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:8, padding:12, borderTop:"1px solid #eee"}}>
        <button onClick={()=>onGrade(card,0)}>Again</button>
        <button onClick={()=>onGrade(card,1)}>Hard</button>
        <button onClick={()=>onGrade(card,2)}>Good</button>
        <button onClick={()=>onGrade(card,3)}>Easy</button>
      </div>
    </div>
  );
}


function ManageView({ decks, cards, addCard, deleteCard, deleteDeck }) {
  const [deckId, setDeckId] = useState(decks[0]?.id || "");
  useEffect(()=>{ if(!deckId && decks[0]) setDeckId(decks[0].id); }, [decks]);
  const [type, setType] = useState("flashcard");
  const [q, setQ] = useState(""); const [a, setA] = useState("");
  const [exp, setExp] = useState(""); const [choices, setChoices] = useState("");

  const submit = () => {
    if (!deckId || !q || !a) return;
    addCard({ deckId, type, q, a, exp, choices: choices.split(";").map(s=>s.trim()).filter(Boolean) });
    setQ(""); setA(""); setExp(""); setChoices("");
  };

  return (
    <div style={{display:"grid", gap:12}}>
      <div style={{border:"1px solid #ddd", borderRadius:12, padding:12, background:"#fff"}}>
        <div style={{display:"grid", gap:8, gridTemplateColumns:"1fr 1fr"}}>
          <select value={deckId} onChange={e=>setDeckId(e.target.value)}>
            {decks.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select value={type} onChange={e=>setType(e.target.value)}>
            <option value="flashcard">Flashcard</option>
            <option value="mcq">Multiple Choice</option>
          </select>
        </div>
        <div style={{display:"grid", gap:8, marginTop:8}}>
          <textarea value={q} onChange={e=>setQ(e.target.value)} placeholder="Question" rows={3}/>
          <textarea value={a} onChange={e=>setA(e.target.value)} placeholder="Answer" rows={3}/>
          <textarea value={exp} onChange={e=>setExp(e.target.value)} placeholder="Explanation (optional)" rows={3}/>
          {type === "mcq" && (
            <input value={choices} onChange={e=>setChoices(e.target.value)} placeholder="Choices (semicolon-separated, include correct answer)"/>
          )}
          <div style={{textAlign:"right"}}><button onClick={submit}>Add</button></div>
        </div>
      </div>

      <div style={{border:"1px solid #ddd", borderRadius:12, overflow:"hidden", background:"#fff"}}>
        <div style={{padding:8, borderBottom:"1px solid #eee", background:"#fafafa", fontSize:14}}>{cards.length} cards</div>
        <ul style={{listStyle:"none", margin:0, padding:0}}>
          {cards.map(c => (
            <li key={c.id} style={{padding:12, borderBottom:"1px solid #f0f0f0"}}>
              <div style={{display:"flex", justifyContent:"space-between", gap:8}}>
                <div>
                  <div style={{fontSize:12, color:"#666", marginBottom:4}}>{c.type.toUpperCase()} · Due {new Date(c.srs?.due || Date.now()).toLocaleDateString()}</div>
                  <div style={{fontWeight:600}}>{c.q}</div>
                  <div style={{fontSize:14, color:"#333", marginTop:4}}>Ans: {c.a}</div>
                </div>
                <div>
                  <button onClick={()=>deleteCard(c.id)}>Delete</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div style={{border:"1px solid #fde2e2", borderRadius:12, padding:12, background:"#fff7f7"}}>
        <div style={{fontWeight:700, color:"#b91c1c", marginBottom:8}}>Danger zone</div>
        <div style={{display:"flex", gap:8}}>
          <select onChange={e=>deleteDeck(e.target.value)} defaultValue="">
            <option value="" disabled>Select deck to delete</option>
            {decks.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}

function EmptyState({ title, subtitle }) {
  return (
    <div style={{textAlign:"center", padding:40, border:"1px dashed #ddd", borderRadius:12, background:"#fff"}}>
      <h3 style={{margin:0, marginBottom:8}}>{title}</h3>
      <p style={{margin:0, color:"#666"}}>{subtitle}</p>
    </div>
  );
}

function AddContentHelp() {
  const sampleCSV =
`type,deck,question,answer,explanation,choices
flashcard,Layer 2,What does STP prevent in Ethernet networks?,Layer 2 loops,Spanning Tree Protocol prevents frame loops that can arise from redundant links,
mcq,Routing,Which routing protocol uses DUAL to compute loop-free paths?,EIGRP,Diffusing Update Algorithm ensures loop-free convergence,EIGRP;OSPF;RIP;IS-IS
mcq,Security,What is the primary benefit of 802.1X on switch ports?,Port-based access control,802.1X authenticates devices before allowing network access,Guest VLAN;Port-based access control;Storm control;BPDU Guard`;

  const downloadSample = () => {
    const blob = new Blob([sampleCSV], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = "sample-ccnp.csv"; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div style={{display:"grid", gap:12}}>
      <div style={{border:"1px solid #ddd", borderRadius:12, padding:12, background:"#fff"}}>
        <div style={{fontWeight:700}}>Three ways to add content</div>
        <ol>
          <li><b>Quick add:</b> Use the Manage tab to create flashcards/MCQs.</li>
          <li><b>Import CSV:</b> Use the header below. <button onClick={downloadSample}>Download a sample</button></li>
          <li><b>Import JSON:</b> Re-import a Backup/Export you saved.</li>
        </ol>
        <p style={{fontSize:12, color:"#555"}}>Tip: summarize key ideas in your own words; avoid copying full textbook text.</p>
      </div>

      <div style={{border:"1px solid #ddd", borderRadius:12, padding:12, background:"#fff"}}>
        <div style={{fontWeight:700, marginBottom:6}}>CSV header</div>
        <pre style={{background:"#f6f6f6", padding:12, borderRadius:8, overflow:"auto"}}>type,deck,question,answer,explanation,choices</pre>
        <div style={{fontWeight:700, margin:"12px 0 6px"}}>Example rows</div>
        <pre style={{background:"#f6f6f6", padding:12, borderRadius:8, overflow:"auto", whiteSpace:"pre-wrap"}}>
flashcard,Layer 2,What does STP prevent in Ethernet networks?,Layer 2 loops,Spanning Tree Protocol prevents frame loops that can arise from redundant links,
mcq,Routing,Which routing protocol uses DUAL to compute loop-free paths?,EIGRP,Diffusing Update Algorithm ensures loop-free convergence,EIGRP;OSPF;RIP;IS-IS
        </pre>
      </div>
    </div>
  );
}
