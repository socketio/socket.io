## [3.4.6](https://github.com/socketio/socket.io/compare/socket.io-parser%403.4.5...socket.io-parser%403.4.6) (2026-12-18)

### Bug Fixes

* add a maximum number of payload elements ([4c5dd0a](https://github.com/socketio/socket.io/commit/4c5dd0a414ab100eb5062994e4c9a2594985bd45))
* add maxBinaryDepth limit for binary packets ([30d0ced](https://github.com/socketio/socket.io/commit/30d0cedf1af1adcd0550d1d498304ab432bdb7dd))
* reject invalid EVENT and ACK packets without data ([fbd63c8](https://github.com/socketio/socket.io/commit/fbd63c89832851b6219bd5c53c3497efe57dd51a))



## [3.4.5](https://github.com/socketio/socket.io-parser/compare/3.4.4...3.4.5) (2026-07-15)


### Bug Fixes

* reject binary packets with zero attachments ([ced94ff](https://github.com/socketio/socket.io/commit/ced94ffa3ac020a8f3c14eb98a3bf34acb14d291))



## [3.4.4](https://github.com/socketio/socket.io-parser/compare/3.4.3...3.4.4) (2026-03-17)


### Bug Fixes

* add a limit to the number of binary attachments ([719f9eb](https://github.com/socketio/socket.io/commit/719f9ebab0772ffb882bd614b387e585c1aa75d4))



## [3.4.3](https://github.com/socketio/socket.io-parser/compare/3.4.2...3.4.3) (2023-05-22)


### Bug Fixes

* check the format of the event name ([2dc3c92](https://github.com/socketio/socket.io-parser/commit/2dc3c92622dad113b8676be06f23b1ed46b02ced))



## [3.4.2](https://github.com/socketio/socket.io-parser/compare/3.4.1...3.4.2) (2022-11-09)


### Bug Fixes

* check the format of the index of each attachment ([04d23ce](https://github.com/socketio/socket.io-parser/commit/04d23cecafe1b859fb03e0cbf6ba3b74dff56d14))



## [3.4.1](https://github.com/socketio/socket.io-parser/compare/3.4.0...3.4.1) (2020-05-13)


### Bug Fixes

* prevent DoS (OOM) via massive packets ([#95](https://github.com/socketio/socket.io-parser/issues/95)) ([dcb942d](https://github.com/socketio/socket.io-parser/commit/dcb942d24db97162ad16a67c2a0cf30875342d55))
