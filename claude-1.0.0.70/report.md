# Release 1.0.0.70, result for 663cf8e

- FAILED: engine-tests-linux
- OK: engine-tests-windows
- OK: wine-shutdown
- FAILED: browser-e2e
- not done: build-linux
- OK: build-windows
- OK: official-shots
- not done: collect
- OK: wine-final
- not done: publish

## What failed
```
!! FAIL closed when its button has left the window
!! FAIL closed by a click beside it
menu: CRASH exit=1
island: CRASH exit=1
thread 'vault::tests::r20_unlock_bruteforce_throttle_persists_and_resets' (10424) panicked at nexus-core/src/vault.rs:2429:9:
test result: FAILED. 351 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 121.21s
error: test failed, to rerun pass `-p nexus-core --lib`
thread 'vault::tests::r20_unlock_bruteforce_throttle_persists_and_resets' (10951) panicked at nexus-core/src/vault.rs:2429:9:
test result: FAILED. 351 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 118.29s
```
