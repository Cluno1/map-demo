#!/usr/bin/env node
/**
 * 批量获取北京地标 bbox（高德版）
 * node fetch_bbox_gaode.mjs
 */
import axios from 'axios'
import fs from 'node:fs'

/****************  1. 参数区  ****************/
const AMAP_KEY = 'a0b0198d512c1a61f14734814215dea2'  
const OUT_FILE = '/Users/zhangliandeng/winShang/code/map-demo/scripts/path.js'

/****************  2. 地标列表  ****************/
const landmarks = [
  '故宫','天安门广场','天坛','颐和园','圆明园','北海公园','景山公园','什刹海',
  '钟楼','鼓楼','雍和宫','孔庙','南锣鼓巷','王府井','前门','大栅栏','国家大剧院',
  '中国国家博物馆','人民大会堂','CCTV总部大楼','国家体育场(鸟巢)','国家游泳中心(水立方)',
  '奥林匹克森林公园','中国科技馆','中华世纪坛','紫竹院公园','朝阳公园','北京大学',
  '清华大学','首都博物馆','中国电影博物馆','军事博物馆','中关村广场','三里屯太古里',
  '798艺术区','望京SOHO','银河SOHO','凤凰中心','国贸','中国尊','北京站','北京西站',
  '北京南站','北京北站','首都机场T3','大兴机场航站楼','雁栖湖会议中心','怀柔科学城',
  '密云水库','古北水镇','八达岭长城','慕田峪长城','黄花城水长城','十三陵定陵','十三陵长陵',
  '法海寺','云居寺','潭柘寺','石景山游乐园','北京植物园','香山公园','八宝山革命公墓',
  '白塔寺(妙应寺)','中国国家图书馆','北京展览馆','中国地质博物馆','北京天文馆',
  '北京动物园','北京海洋馆','首钢园区','北京欢乐谷','国家会议中心','国家体育馆',
  '国家网球中心','凯迪拉克中心(五棵松)','工人体育场','首都体育馆','北京国际会议中心',
  '东岳庙','大钟寺','法源寺','牛街礼拜寺','红砖美术馆','今日美术馆','民族文化宫',
  '银锭桥','中国美术馆','中国人民大学','北京航空航天大学','北京理工大学','北京科技大学',
  '北京交通大学','中国传媒大学','中国政法大学昌平校区','北京林业大学','北京邮电大学',
  '首都医科大学','中央民族大学','北京师范大学','北京体育大学'
]
const landmarks1= ['北京大学']

/****************  3. 网络请求  ****************/
async function fetchDetailBoundary(id) {
  const url = `https://ditu.amap.com/detail/get/detail?id=${id}`
  const { data } = await axios.get(url, { timeout: 10000 })
  const pickShape = (obj) => {
    const stack = [obj]
    while (stack.length) {
      const cur = stack.pop()
      if (!cur) continue
      if (typeof cur === 'string') {
        if (/\d+\.?\d*[,\-_]\d+\.?\d*(;|\|)/.test(cur)) return cur
      } else if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) stack.push(cur[i])
      } else if (typeof cur === 'object') {
        for (const v of Object.values(cur)) stack.push(v)
      }
    }
    return null
  }
  const shapeStr = pickShape(data)
  if (!shapeStr) return null
  const normalized = String(shapeStr).replace(/_/g, ',')
  const parts = normalized.split(/\|/).filter(Boolean)
  const first = parts[0]
  const pts = first.split(';').map(s => s.split(',').map(Number)).filter(p => p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
  if (!pts.length) return null
  const lats = pts.map(p => p[1])
  const lngs = pts.map(p => p[0])
  return { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lngs), east: Math.max(...lngs) }
}

async function fetchBBox(name) {
  const url = 'https://restapi.amap.com/v3/place/text'
  const { data } = await axios.get(url, {
    params: {
      key: AMAP_KEY,
      keywords: name,
      city: '北京',
      output: 'json',
      extensions: 'all'
    },
    timeout: 10000
  })
  console.log(data,'data')

  // const testUrl = 'https://restapi.amap.com/v3/place/text?keywords=北京大学&city=beijing&offset=20&page=1&extensions=all&key='+AMAP_KEY

  //   const { data: testData } = await axios.get(testUrl, { timeout: 10000 })
  //   console.log(testData,'testData')
        
  if (data.status !== '1' || !data.pois?.length) return null

  const poi = data.pois[0]
  // 优先用返回的边界 polygon，否则按中心点+默认半径
  if (poi.boundary) {
    const pts = poi.boundary.split(';').map(p => p.split(',').map(Number)) // [[lng,lat], ...]
    const lats = pts.map(p => p[1]), lngs = pts.map(p => p[0])
    return {
      south: Math.min(...lats),
      north: Math.max(...lats),
      west:  Math.min(...lngs),
      east:  Math.max(...lngs)
    }
  } else {
    const byDetail = await fetchDetailBoundary(poi.id).catch(() => null)
    if (byDetail) return byDetail
    const [lng, lat] = poi.location.split(',').map(Number)
    const radius = 500
    const delta = radius / 111000
    return { south: lat - delta, north: lat + delta, west: lng - delta, east: lng + delta }
  }
}

/****************  4. 主流程  ****************/
async function run() {
  const polygons = []
  const LIMIT = Number(process.env.LIMIT || landmarks.length)
  for (const name of landmarks.slice(0, LIMIT)) {
    try {
      const box = await fetchBBox(name)
      if (!box) {
        console.error(`[skip] ${name} 未找到`)
        continue
      }
      const { south, north, west, east } = box
      polygons.push({
        name,
        path: [
          [west, north],
          [east, north],
          [east, south],
          [west, south]
        ]
      })
      console.log(`[ok] ${name}`)
      await new Promise(r => setTimeout(r, 300))
    } catch (e) {
      console.error(`[err] ${name} ${e.message}`)
    }
  }

  // 5. 写文件
  const lines = []
  lines.push('const polygons = []')
  for (const p of polygons) {
    const n = p.name.replace(/'/g, "\\'")
    const [[w,n1],[e,n2],[e2,s],[w2,s2]] = p.path
    lines.push(
      `polygons.push({ name: '${n}', path: [[${w},${n1}],[${e},${n2}],[${e2},${s}],[${w2},${s2}]] })`
    )
  }
  lines.push('export default polygons')
  fs.writeFileSync(OUT_FILE, lines.join('\n'))
  console.log(`\nall done → ${OUT_FILE}`)
}

run().catch(console.error)
