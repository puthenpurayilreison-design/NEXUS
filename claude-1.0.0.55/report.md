# Release 1.0.0.55, result for b718295

- OK: engine-tests-linux
- FAILED: engine-tests-windows
- OK: wine-shutdown
- OK: browser-e2e
- OK: build-linux
- OK: build-windows
- OK: official-shots
- OK: collect
- OK: wine-final
- not done: publish

## What failed
```
thread 'downloader::tests::pause_resume_and_cancel_over_several_connections' (4428) panicked at nexus-core\src\downloader.rs:1464:9:
test result: FAILED. 330 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 100.51s
error: test failed, to rerun pass `-p nexus-core --lib`
```
