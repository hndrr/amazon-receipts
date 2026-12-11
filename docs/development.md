# 開発

```
node --test tests/*.test.mjs
node scripts/package.mjs
```

テストで見ているもの:

- Google Drive・freee への送信（cloud.js）
- manifest と zip の中身のずれ

通信は偽物に差し替えていて、実際の Google・freee・Amazon にはつなぎません。
