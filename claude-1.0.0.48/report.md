# Release 1.0.0.48, result for 0385656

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
thread 'downloader::tests::several_connections_are_faster_and_the_file_is_the_same' (7248) panicked at nexus-core\src\downloader.rs:1480:13:
test result: FAILED. 277 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 86.77s
error: test failed, to rerun pass `-p nexus-core --lib`
```
