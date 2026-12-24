import { useId } from "react";
import type { Requirement, Item } from "../../lib/connectIpc";
import { CBtn, Select, TextField } from "../ux";

const names = { ci: "Successful CI checks", branch: "Exact branch tip", merged: "Merged pull request" };

export function describeRule(rule: Requirement) {
  return [names[rule.kind], rule.repo, rule.kind === "merged" ? "#" + rule.target : rule.target, rule.sha]
    .filter(Boolean).join(" · ");
}

export function validRules(rules: Requirement[]) {
  return rules.every((r, i) => r.repo === rules[0].repo &&
    /^[a-z0-9_][a-z0-9_.-]*\/[a-z0-9_][a-z0-9_.-]*$/i.test(r.repo) &&
    /^[a-f0-9]{40}$/i.test(r.sha) &&
    (r.kind === "ci" || (r.kind === "merged" ? /^[1-9]\d{0,9}$/.test(r.target) :
      r.target.split("/").every((s) => /^[a-z0-9_][a-z0-9_.-]*$/i.test(s) && !s.includes("..") && !s.endsWith(".lock") && !s.endsWith(".")))) &&
    rules.findIndex((other) => describeRule(other) === describeRule(r)) === i);
}

export function RuleEditor({ rules, change, ready }: {
  rules: Requirement[]; change: (rules: Requirement[]) => void; ready: boolean;
}) {
  const id = useId();
  return (
    <>
      {rules.length > 0 && (
        <>
          <h4>GitHub prerequisites</h4>
          <p className="ux-connect-panel-hint">
            Agent requests in either direction wait for every check. Connect reads the requesting session’s
            GitHub repository about once a minute and again before delivery. It uses the workspace’s GitHub account or the active account if none is set.
            Ask with the full work commit. Each prerequisite can name a different commit.
          </p>
          <label htmlFor={id}>Repository</label>
          <TextField id={id} wide value={rules[0].repo} placeholder="owner/repository" required
            onChange={(repo) => change(rules.map((r) => ({ ...r, repo: repo.trim() })))} />
          {!ready && <p className="ux-connect-panel-alert">Check both sessions and choose both directions, or remove the prerequisites.</p>}
        </>
      )}
      {rules.map((r, i) => {
        const key = id + "-" + i;
        const update = (patch: Partial<Requirement>) => change(rules.map((v, j) => i === j ? { ...v, ...patch } : v));
        return (
          <div className="ux-connect-review" key={key}>
            <label htmlFor={key}>Prerequisite {i + 1}</label>
            <Select id={key} value={r.kind} options={Object.entries(names).map(([value,label]) => ({value,label}))}
              onChange={(kind) => update({ kind: kind as Requirement["kind"], target: "" })} />
            {r.kind !== "ci" && <>
              <label htmlFor={key+"-target"}>{r.kind === "branch" ? "Branch" : "Pull request number"}</label>
              <TextField id={key+"-target"} wide value={r.target} required maxLength={160}
                onChange={(target) => update({ target: target.trim() })} />
            </>}
            <label htmlFor={key+"-sha"}>{r.kind === "merged" ? "Pull request head commit" : "Required commit"} {i + 1}</label>
            <TextField id={key+"-sha"} wide value={r.sha} required maxLength={40} placeholder="40-character commit ID"
              onChange={(sha) => update({ sha: sha.trim().toLowerCase() })} />
            <CBtn size="sm" tone="quiet" onClick={() => change(rules.filter((_, n) => n !== i))}>
              Remove prerequisite {i + 1}
            </CBtn>
          </div>
        );
      })}
      {rules.length < 3 && ready && (
        <CBtn size="sm" onClick={() => change([...rules, { repo: rules[0]?.repo ?? "", kind: "ci", sha: "", target: "" }])}>
          Add GitHub prerequisite
        </CBtn>
      )}
      {!validRules(rules) && <p className="ux-connect-panel-hint">Enter the repository, a different condition for each row and each full commit ID.</p>}
    </>
  );
}

const states = {
  pending: "Pending", verified: "Verified", failed: "Failed", different: "Different commit", unknown: "Unverified",
};

export function WorkDetails({ item }: {item: Item}) {
  return <>
    {item.evidence?.map(({rule,state,checked}, i) => (
      <div className="ux-connect-review" key={i}>
        <strong>GitHub · {states[state]}</strong>
        <p>Required · {describeRule(rule)}</p>
        <p className="ux-connect-panel-hint">
          {checked ? "Checked at " + new Date(checked).toLocaleTimeString() : "Waiting for first check"}
          {state === "unknown" && " · Check the repository, GitHub access and the exact commit."}
        </p>
      </div>
    ))}
    {item.progress?.map((p, i) => (
      <div className="ux-connect-review" key={"report-" + i}>
        <strong>Agent report · {p.stage}</strong>
        <p className="ux-connect-message-text">{p.text}</p>
        <p className="ux-connect-panel-hint">{new Date(p.at).toLocaleTimeString()} · Reported by {item.kind === "task" ? "the chat that got the task" : "the requesting session"}</p>
      </div>
    ))}
  </>;
}
