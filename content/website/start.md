---
title: Get started
---

Run your own copy. It takes a few minutes.

## On your own computer

You need [Node.js](https://nodejs.org) 22.13 or later.

```sh
git clone https://github.com/jkassen18-del/superstack
cd superstack
npm ci
npm start
```

1. Open `http://localhost:8787/sign-in#setup`
2. Enter the setup secret `local-setup-secret`, your name and your email
3. Create a passkey when your device asks
4. Choose **New team**, then **New page**

Pages are kept on your computer, in the folder `data`.

## For your organisation

Super Stack runs on your own server, on any cloud or in a container, and needs no other service. [Run your own site](https://github.com/jkassen18-del/superstack/blob/main/docs/host.md) has the steps.

> [!WARNING] This is an early version. Do not keep your only copy of a document in it. [[What is planned]] lists what is missing.

The [source code](https://github.com/jkassen18-del/superstack) is on GitHub. New to it? Read [[What Super Stack is]].
