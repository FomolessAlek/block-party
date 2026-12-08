# Block Party for BUSY Bar

The Bitcoin network on your BUSY Bar. Every time a new block is found, a block drops onto the display and the status light blinks orange.

## What it shows

Turn the wheel or press OK to switch views:

- **Block**: the latest block height, how long ago it was found and how many transactions it holds.
- **Fees**: what it costs to get into the next block, in 30 minutes and in an hour, in sat/vB.
- **Halving**: blocks left until the next halving, and roughly when it will happen.
- **Price**: the price of one bitcoin, and how many sats one unit of your currency buys.

The back display shows all of it at once.

Press Back to quit.

## Settings

- **Price currency**: USD, EUR, GBP, CAD, CHF, AUD or JPY.
- **Blink the light on a new block**: on by default.

## Notes

- Checks for a new block every 30 seconds, fees every 2 minutes and the price every 10 minutes, one request at a time.
- The halving date assumes 10-minute blocks.
- Data: the public [mempool.space](https://mempool.space) API.

## Build

Run npm ci, then npx busy-cli build.

License: MIT
