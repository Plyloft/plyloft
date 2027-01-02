import { ELSEWHERE_HEADING, SEARCH_APP_LABEL, nothingFoundLine, resultsHeading, type ElsewhereEntry } from "../../lib/settingsSearch";
import type { WallResult, WallResultGroup } from "../../lib/wallSettings";
import { machineWords } from "../../lib/platform";

/** A press does something: what isn't a choice any more, or is a button of the
 *  window, is only said. */
const opens = (r: WallResult) => "here" in r.move || ("opens" in r.move && !!r.move.opens && !["help", "first-card"].includes(r.move.opens));

export function WallResults({
  query,
  groups,
  elsewhere,
  absentNote,
  headingId,
  onOpen,
  onElsewhere,
  onSearchApp,
}: {
  query: string;
  groups: readonly WallResultGroup[];
  elsewhere: readonly ElsewhereEntry[];
  absentNote: string | null;
  headingId: string;
  onOpen: (r: WallResult) => void;
  onElsewhere: (e: ElsewhereEntry) => void;
  onSearchApp: () => void;
}) {
  const none = groups.length === 0;
  return (
    <div className="ux-results" role="group" aria-labelledby={headingId}>
      <h1 id={headingId} className="ux-results-heading">
        {resultsHeading(query)}
      </h1>
      {none && <p className="ux-results-lede">{nothingFoundLine(query, absentNote)}</p>}
      {groups.map((g) => (
        <div key={g.name} className="ux-results-group">
          <h2 className="ux-results-scope">{g.name}</h2>
          <ul className="ux-results-list">
            {g.results.map((r, i) => {
              const inside = (
                <>
                  <span className="ux-result-label">
                    {machineWords(r.label)}
                    {r.was && <span className="ux-result-was"> · was {machineWords(r.was)}</span>}
                  </span>
                  <span className="ux-result-trail">
                    {machineWords(r.trail)}
                    {r.value && <span className="ux-result-value">{r.value}</span>}
                  </span>
                </>
              );
              return (
                <li key={`${i}:${r.label}`}>
                  {opens(r) ? (
                    <button type="button" className="ux-result" onClick={() => onOpen(r)}>
                      {inside}
                      <span className="ux-result-chevron" aria-hidden>
                        ›
                      </span>
                    </button>
                  ) : (
                    <div className="ux-result wall-said">{inside}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {elsewhere.length > 0 && (
        <div className="ux-results-group">
          <h2 className="ux-results-scope">{ELSEWHERE_HEADING}</h2>
          <ul className="ux-results-list">
            {elsewhere.map((e) => (
              <li key={e.id}>
                <button type="button" className="ux-result" onClick={() => onElsewhere(e)}>
                  <span className="ux-result-label">{e.label}</span>
                  <span className="ux-result-trail">{e.hint ? `${e.where} · ${e.hint}` : e.where}</span>
                  <span className="ux-result-chevron" aria-hidden>
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {none && (
        <div className="ux-results-group">
          <ul className="ux-results-list">
            <li>
              <button type="button" className="ux-result" onClick={onSearchApp}>
                <span className="ux-result-label">{SEARCH_APP_LABEL}</span>
                <span className="ux-result-trail">Commands, files, text in your files and past chats</span>
                <span className="ux-result-chevron" aria-hidden>
                  ›
                </span>
              </button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
