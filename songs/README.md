# songs/

Drop `.mid` files in here. They appear in the song picker on the next reload — there is no
manifest or index to update. You can also drag a `.mid` straight onto the canvas to play it
once without saving it here.

`.mid` files are gitignored, so purchased or copyrighted scores stay on your machine.

## Getting a MIDI

Any standard MIDI file works. Export one from MuseScore, Logic, or whatever you already use,
or use a `.mid` you own.

## What makes a good lesson file

- **Two tracks** — the first becomes the right hand, the rest the left. One-track files get
  split at middle C instead, which is a guess and sometimes wrong.
- **Notes from C3 up.** The mic detector cannot separate semitones below C3 (see the root
  README), so deep left-hand parts are unreliable.
- **Short.** A 16-bar excerpt is a better lesson than a full arrangement.
