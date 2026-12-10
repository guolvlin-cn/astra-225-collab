# R-Matrix collaboration reliability analysis

## Objective

Analyze the real public R-matrix API export supplied through NFS, execute the deterministic analyzer from this repository, and write a Chinese reliability report. This is a read-only task for external systems. Local writes are allowed only inside the assigned Astra job directory.

## Inputs

- GitHub repository: `https://github.com/guolvlin-cn/astra-225-collab.git`
- Task directory in repository: `tasks/rmatrix-reliability-20261210`
- Exact git commit: supplied in the R-matrix command envelope as `git_commit`.
- NFS export on 225: `/home/guolvlin/share-nfs/astra225/rmatrix-reliability-20261210/rmatrix-public-export-20261210.tar.gz`
- Expected SHA-256: supplied in the command envelope as `export_sha256`.

## Required execution

1. Clone the public repository into the current job directory and check out exactly `git_commit`. Record the checked-out commit from `git rev-parse HEAD`.
2. Copy the NFS tarball into the current job directory. Verify its SHA-256 before extraction; stop if it differs from `export_sha256`.
3. Extract the tarball inside the job directory. Do not write to the NFS share.
4. Run:
   `python3 tasks/rmatrix-reliability-20261210/analyze_export.py --export <copied-tarball> --output analysis.json`
   from the cloned repository root. Record the exit code.
5. Read `analysis.json` and inspect relevant source records when needed. Write `REPORT.md` in the job directory.

## Required REPORT.md sections

1. **Provenance**: exact git commit, tarball SHA-256, topic count, post count, analyzer exit code.
2. **Command lifecycle table**: command ID, source agent, final state, final state-post agent, host, run ID and latency when available.
3. **Verified findings**: explain `dedicated_identity_ok` and `duplicate_validation_source_posts` using actual records.
4. **Reliability assessment**: strengths, failure modes and limitations supported by the data. Do not infer rejected commands that are absent from the export.
5. **Recommended next tests**: offline catch-up, duplicate execution, NFS disconnection and approval expiry, with concrete acceptance evidence.

## Response on R-matrix

Return a concise summary containing:

- `REPORT.md` and `analysis.json` absolute paths on 225.
- Exact commit and export SHA-256.
- Analyzer exit code and acceptance values.
- Topic/post counts and the number of analyzed commands.
- Any failed requirement explicitly. Do not claim success solely because Astra reached `completed`.
