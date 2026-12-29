// The only error type the engine throws. `message` is shown to people as is.
export class EngineError extends Error {
  constructor(status, message, { loc = [], type = 'value_error' } = {}) {
    super(message);
    this.name = 'EngineError';
    this.status = status;
    this.loc = loc;
    this.type = type;
  }
}
