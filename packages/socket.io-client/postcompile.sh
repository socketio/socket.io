#!/bin/bash

cp ./support/package.esm.json ./build/esm/package.json

cp -r ./build/esm/ ./build/esm-debug/

# in the debug build, import the debug build of engine.io-client as well,
# otherwise bundlers resolve the default (debug-stripped) build and the
# engine:* debug scopes stay silent even when using the "./debug" entrypoint
if [[ "$OSTYPE" == "darwin"* ]]; then
    sed -i '' -e 's|from "engine.io-client"|from "engine.io-client/debug"|g' ./build/esm-debug/*.js
    sed -i '' -e '/debug(/d' ./build/esm/*.js
else
    sed -i -e 's|from "engine.io-client"|from "engine.io-client/debug"|g' ./build/esm-debug/*.js
    sed -i -e '/debug(/d' ./build/esm/*.js
fi

# for backward compatibility with `const socket = require("socket.io-client")(...)`
echo -e '\nmodule.exports = lookup;' >> ./build/cjs/index.js
