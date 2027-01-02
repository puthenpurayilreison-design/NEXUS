# Release 1.0.0.82, result for d569d0e

- OK: engine-tests-linux
- FAILED: engine-tests-windows
- OK: wine-shutdown
- OK: browser-e2e
- OK: build-linux
- OK: build-windows
- OK: official-shots
- not done: collect
- OK: wine-final
- not done: publish

## What failed
```
thread 'virus::tests::others_are_asked_with_the_fingerprint_alone_and_the_file_goes_only_when_told' (4524) panicked at nexus-core\src\virus\tests.rs:112:73:
test result: FAILED. 646 passed; 1 failed; 14 ignored; 0 measured; 0 filtered out; finished in 109.07s
error: test failed, to rerun pass `-p nexus-core --lib`
```
