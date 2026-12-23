(function (global) {
  'use strict';

  function connectRadioSocket(handlers = {}) {
    if (typeof global.io !== 'function') {
      console.warn('Socket.IO client library not loaded.');
      return null;
    }

    const socket = global.io({
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 6000,
    });

    socket.on('connect', () => {
      if (handlers.onConnect) handlers.onConnect(socket);
      socket.emit('broadcast:sync');
    });

    socket.on('disconnect', (reason) => {
      if (handlers.onDisconnect) handlers.onDisconnect(reason);
    });

    socket.on('connect_error', (err) => {
      if (handlers.onError) handlers.onError(err);
    });

    if (handlers.onState) socket.on('broadcast:state', handlers.onState);
    if (handlers.onEnded) socket.on('broadcast:ended', handlers.onEnded);
    if (handlers.onListenerCount) socket.on('listeners:count', handlers.onListenerCount);
    if (handlers.onRjSpeaking) socket.on('rj:speaking', handlers.onRjSpeaking);
    if (handlers.onRjConnection) socket.on('rj:connection', handlers.onRjConnection);
    if (handlers.onAnnouncement) socket.on('announcement:new', handlers.onAnnouncement);
    if (handlers.onAdminError) socket.on('admin:error', handlers.onAdminError);

    return socket;
  }

  global.connectRadioSocket = connectRadioSocket;
})(window);
