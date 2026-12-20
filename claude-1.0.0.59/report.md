# Release 1.0.0.59, result for 817f703

- FAILED: engine-tests-linux
- OK: engine-tests-windows
- OK: wine-shutdown
- OK: browser-e2e
- not done: build-linux
- OK: build-windows
- OK: official-shots
- not done: collect
- OK: wine-final
- not done: publish

## What failed
```
thread 'vault::tests::r20_unlock_bruteforce_throttle_persists_and_resets' (10219) panicked at nexus-core/src/vault.rs:2411:9:
test result: FAILED. 316 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 131.08s
error: test failed, to rerun pass `-p nexus-core --lib`
thread 'vault::tests::r20_unlock_bruteforce_throttle_persists_and_resets' (10698) panicked at nexus-core/src/vault.rs:2411:9:
test result: FAILED. 316 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 130.21s
```
