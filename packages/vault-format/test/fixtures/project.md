---
# frontmatter comment stays
labkit: project
schema: 1
id: p_ABC234
title: "Quoted title"
slug: quoted-title
status: active # status comment
stage: 'phase: one'
owner: null
created: 2026-11-01T09:00:00+08:00
updated: 2026-11-29T10:00:00+08:00
start:
end: null
progress: null
tags: &project-tags
  - alpha # tag comment
  - "beta:gamma"
roots:
  - id: root_ABC234
    path: data/raw
    label: "Data root"
    metadata:
      owner: lab
      flags: [a, b]
  - id: root_DEF567
    path: data/output
    future: { nested: true }
tagAlias: *project-tags
future:
  nested:
    keep: yes
---
#    H1 title   

## 目标
Keep **all** body formatting.

## 下一步
- Run the assay.

## Unknown section
Do not normalize this line.
