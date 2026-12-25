// The movements of the vault, on the real engine (qa/moves.mjs does the others on the demo).
process.argv[2] = 'vault'; await import('./moves.mjs');
