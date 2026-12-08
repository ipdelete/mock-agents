# Known limits of the soul drift report

Every report written by `evals/compare.js` includes this file, so whoever reads a verdict sees these limits.

- **The judge leans slightly against markdown-heavy replies (RK1-judge-markdown).** The first-proof judge, `ollama-cloud-kimi-k3.1-pro`, was checked before any paid run on 20 stored replies, each graded as-is and with markdown stripped. It agreed with itself on 9 of 10 replies per subject model. The one flip on the markdown-heavy model came from a reply with a table and a list (RUN-e-judge-bias). The judge input was not changed (DQ2-judge-change), so a judged verdict can tilt against a reply that uses headings, tables, lists or bold. Where the reference and candidate replies differ in markdown, the report marks the check with **markdown differs**. Read those replies side by side before trusting the verdict.
- **The judge has not been checked against a human reader on tone.** A verdict says the judge's reading of the rubric changed, not that a person would agree.
- **The noise band comes from two reference runs.** Two runs give the smallest band that could be measured; a third might show a wider swing.
