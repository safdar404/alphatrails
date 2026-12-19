---
title: TerraFleet API
emoji: 🚚
colorFrom: blue
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
---

TerraFleet logistics GIS API. Source: https://github.com/safdar404/alphatrails

Set these in the Space's Settings > Variables and secrets:

- Secret `DATABASE_URL`: the Neon connection string (postgresql://...?sslmode=require)
- Secret `SECRET_KEY`: a long random string
- Variable `CORS_ORIGINS`: https://safdar404.github.io
