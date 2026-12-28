# Release 1.0.0.80, result for 4a95032

- OK: engine-tests-linux
- OK: engine-tests-windows
- OK: wine-shutdown
- FAILED: browser-e2e
- OK: build-linux
- OK: build-windows
- OK: official-shots
- not done: collect
- OK: wine-final
- not done: publish

## What failed
```
walls: CRASH exit=1 in 421 s
living: CRASH exit=1 in 2876 s
  FAIL converter: its glass is there from the first picture 2 pictures, 0 without, 0 hidden
  FAIL compressor: its glass is there from the first picture 2 pictures, 0 without, 0 hidden
!!   FAIL converter: its glass is there from the first picture 2 pictures, 0 without, 0 hidden
!!   FAIL compressor: its glass is there from the first picture 2 pictures, 0 without, 0 hidden
!!   FAIL moon: it moves, also with Windows animations off 2 frames in 2.5 seconds
```
