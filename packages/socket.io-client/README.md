

# socket.io-client

[![Build Status](https://github.com/socketio/socket.io/actions/workflows/ci-socket.io-client.yml/badge.svg)](https://github.com/socketio/socket.io/actions/workflows/ci-socket.io-client.yml)
[![NPM version](https://badge.fury.io/js/socket.io-client.svg)](https://www.npmjs.com/package/socket.io-client)
![Downloads](http://img.shields.io/npm/dm/socket.io-client.svg?style=flat)
[![](http://slack.socket.io/badge.svg?)](http://slack.socket.io)

[![Sauce Test Status](https://saucelabs.com/browser-matrix/socket.svg)](https://saucelabs.com/u/socket)

## Documentation

Please see the documentation [here](https://socket.io/docs/v4/client-initialization/).

The source code of the website can be found [here](https://github.com/socketio/socket.io-website). Contributions are welcome!

## Debug / logging

By default, the ESM build does not include the `debug` package in browser environments, because it increases the bundle size. In Node.js, the debug output is always included.

To enable the debug output in the browser, import the `./debug` entrypoint instead of the main entrypoint:

```js
import { io } from "socket.io-client/debug";
```

Then, run the following command on the browser console – including the desired scope – and reload your app page:

```
localStorage.debug = '*';
```

And then, filter by the scopes you're interested in. See also: https://socket.io/docs/v4/logging-and-debugging/

## License

[MIT](/LICENSE)
