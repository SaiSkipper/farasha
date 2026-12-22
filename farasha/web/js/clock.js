// A steady beat for when the window is hidden: browsers stop drawing then, but not workers.
setInterval(() => postMessage(0), 1000 / 30);
