# veBTC Gauge — veTokenomics on Bitcoin L1

First veTokenomics protocol on Bitcoin L1. Lock BTC to get vePower, vote on gauges to direct emissions, bribe voters, and claim bribes. Powered by OP_NET.

## Contract
`opt1sqqxc5z74snjek8ea4aah0ryjh7czwk3mcuchl2zh`

## Features
- Lock BTC → receive vePower (amount × duration / maxLock)
- Vote on gauges with vePower
- Create new gauges on Bitcoin L1
- Bribe voters to influence gauge weights
- Claim bribes proportional to gauge votes
- Epoch-based reward distribution

## Stack
- Smart Contract: AssemblyScript → WASM · OP_NET Bitcoin L1
- Frontend: Vanilla HTML/CSS/JS · Single file
- Deploy: Vercel

## Live
https://bitcoin-vebtc-gauge.vercel.app
