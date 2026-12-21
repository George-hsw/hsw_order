# Sealing

Seal the dataset **before** anyone runs it against the assistant.
1. Finish the dataset (`dataset.json`) and validate it against `EVALUATION_SCHEMA.json`.
2. Record its hash and the fixture's: `sha256sum dataset.json fixture_retail.sql > SEAL.txt` (on Windows: `certutil -hashfile dataset.json SHA256`).
3. Write the seal date and your name at the top of `SEAL.txt`. Hand over `dataset.json` and `SEAL.txt` together.
4. The runner records the dataset hash in its results. A dataset whose hash differs from `SEAL.txt` is rejected.
5. After the single sealed run, the dataset is *observed*. Any later fix to the assistant must be judged on a new set; keep this one only as regression data.
