# Release 1.0.0.77, result for 6cbfdc5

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
thread 'order::tests::a_folder_is_looked_at' (10373) panicked at nexus-core/src/order/tests.rs:42:5:
test result: FAILED. 573 passed; 1 failed; 13 ignored; 0 measured; 0 filtered out; finished in 128.22s
error: test failed, to rerun pass `-p nexus-core --lib`
thread 'order::tests::a_folder_is_looked_at' (11338) panicked at nexus-core/src/order/tests.rs:42:5:
test result: FAILED. 573 passed; 1 failed; 13 ignored; 0 measured; 0 filtered out; finished in 126.80s
```
