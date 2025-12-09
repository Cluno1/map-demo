<template>
    <div style="height: 90vh;width: 100vw;">
        <h1>地图测试 合并算法: Greiner-Hormann算法</h1>
        <div id="map-container"></div>
        <div
            style="position: absolute;top: 20px;right: 10px;background-color: white;color:white; padding: 10px; border-radius: 5px; display: flex;flex-direction: column; gap: 10px;">
            <Tooltip trigger="hover" :content="editMsg" position="left">
                <Button @click="openEdit" style="background-color: green; color: white;">编辑多边形</Button>
            </Tooltip>
            <Tooltip trigger="hover" content="关闭编辑器，停止拖拽节点" position="left">
                <Button @click="closeEdit">关闭编辑</Button>
            </Tooltip>


            <Tooltip trigger="hover" :content="mergeMsg" position="left">
                <Button @click="mergeStartPolygons" style="background-color: orange; color: white;">选择合并</Button>
            </Tooltip>
            <Tooltip trigger="hover" content="将已勾选的多边形合并为新区域" position="left">
                <Button @click="mergeConfirmPolygons">确认合并</Button>
            </Tooltip>

            <Tooltip trigger="hover" :content="splitMsg" position="left">
                <Button @click="splitPolygon" style="background-color: red; color: white;">进入拆分</Button>
            </Tooltip>
            <Tooltip trigger="hover" content="退出拆分模式并清理绘制工具" position="left">
                <Button @click="closeSplitPolygon">退出拆分</Button>
            </Tooltip>



        </div>
        <div
            style="position: absolute;bottom: 160px;right: 10px;background-color: white; padding: 10px; border-radius: 5px; display: flex;flex-direction: column; gap: 10px;">
            <div>
                名称：{{ selectedName }}
            </div>
            <div v-for="(item, index) in path" :key="index">
                {{ '经度:' + item[0] + '; 纬度:' + item[1] }}
            </div>

        </div>

    </div>
</template>

<script setup>
import { Button, Message, Tooltip } from '@arco-design/web-vue'
// Vue 组合式 API：生命周期与响应式变量
import { onMounted, ref } from 'vue'


// 预置的矩形（四点）多边形数据，包含若干景点的名称与坐标
import polygons from '../../scripts/path.js'
// Greiner-Hormann 多边形布尔运算库：支持并集/交集/差集
import { union } from 'greiner-hormann'
import { convex, point, featureCollection, lineString, polygon, booleanIntersects, buffer, difference } from '@turf/turf'

// 编辑多边形的提示信息
const editMsg = ref('开启当前选中多边形的编辑模式. 支持拖拽节点调整多边形轮廓')
// 选择合并多边形的提示信息
const mergeMsg = ref('进入合并选择模式，点击多边形进行勾选. 确认合并后，所有勾选的多边形将合并为一个新区域. 利用Greiner-Hormann算法实现多个重叠多边形合并为一个凹包多边形,当不重叠时,回退为truf库union方法合并为一个凸包多边形')
// 拆分多边形的提示信息
const splitMsg = ref('进入拆分模式，使用高德地图MouseTool插件(左键单击鼠标开始绘线,左键再次单击鼠标可绘制折线,左键双击结束绘线)在地图上绘制一条线进行拆分. 确认拆分后，使用truf库的difference方法将多边形拆分为多个多边形')


// 全部的多边形数据（响应式）：作为业务层原始数据源
const polygonsData = ref(polygons)

// 当前激活的高德地图多边形编辑器实例（AMap.PolyEditor）
let polyEditor = null;
// 由 AMap.Polygon 实例组成的数组（覆盖物集合），与 polygonsData 一一对应
let overlays = []

// 是否处于“拆分”模式（true 时，允许用户用鼠标画线进行拆分）
const selectingForSplit = ref(false)
// 高德地图鼠标绘制工具实例（AMap.MouseTool），用于画线
let mouseTool = null

// 高德地图实例
let map = null
// 当前选中的多边形索引（用于高亮与右侧坐标展示）
const selectedIndex = ref(0)
// 当前选中的多边形名称（展示给用户）
const selectedName = ref('')

// 多边形轮廓线的节点坐标数组
const path = ref(polygonsData.value[0]?.path ?? [])

// 打开多边形编辑模式（可拖拽节点），仅针对当前选中的多边形
const openEdit = () => { if (polyEditor) { polyEditor.open(); Message.success('已开启编辑模式') } else { Message.warning('请先选择多边形') } }
// 关闭多边形编辑模式
const closeEdit = () => { if (polyEditor) { polyEditor.close(); Message.info('已关闭编辑模式') } else { Message.warning('当前未开启编辑') } }
// 是否处于“选择合并”模式（true 时，点击多边形切换选中状态）
const selectingForMerge = ref(false)
// 记录用户当前勾选用于合并的多边形索引集合
const selectedMergeIndices = ref([])
// 进入“选择合并”模式，重置状态并将所有覆盖物样式恢复为默认
const mergeStartPolygons = () => {
    if (selectingForMerge.value) {
        selectingForMerge.value = false
        selectedMergeIndices.value = []
        overlays.forEach(o => o.setOptions({ fillColor: 'skyblue', borderWeight: 1, strokeColor: 'red' }))
        Message.info('已退出选择合并模式')
        return
    }
    selectingForMerge.value = true
    selectedMergeIndices.value = []
    overlays.forEach(o => o.setOptions({ fillColor: 'skyblue', borderWeight: 1, strokeColor: 'red' }))
    Message.info('已进入选择合并模式')
}
// 执行合并确认：将用户选中的多个多边形进行几何并集，生成一个新多边形，删除旧的并更新展示
const mergeConfirmPolygons = () => {
    if (!selectingForMerge.value) { Message.warning('请先进入选择合并模式'); return }
    if (selectedMergeIndices.value.length < 2) {
        selectingForMerge.value = false
        selectedMergeIndices.value = []
        Message.warning('至少选择两个区域进行合并')
        return
    }
    console.log(selectedMergeIndices.value, '开始合并')

    // 将 AMap.Polygon 实例转换为 GH 库需要的坐标环（[[lng,lat], ...]）
    const getRing = (poly) => poly.getPath().map(i => [i.getLng(), i.getLat()])

    // GH 库在仅有一个输出环时可能直接返回单环而非多环；统一包装为二维数组格式
    const normalize = (res) => {
        if (!res) return []
        return typeof res[0][0] === 'number' ? [res] : res
    }

    // 计算坐标环的近似面积，用于选择最大环作为最终合并结果（避免产生多个不相连的区域）
    const area = (ring) => {
        let s = 0
        for (let i = 0; i < ring.length; i++) {
            const [x1, y1] = ring[i]
            const [x2, y2] = ring[(i + 1) % ring.length]
            s += x1 * y2 - x2 * y1
        }
        return Math.abs(s) / 2
    }

    // 收集被选中覆盖物的坐标环
    const ringsToMerge = selectedMergeIndices.value.map(i => getRing(overlays[i]))
    console.log(ringsToMerge, '收集被选中覆盖物的坐标环')
    // 迭代做并集：从第一个环开始，依次与后续环求并集；GH 库返回可能是多个环
    let current = [ringsToMerge[0]]
    for (let k = 1; k < ringsToMerge.length; k++) {
        const next = ringsToMerge[k]
        const out = []
        for (const r of current) {
            const u = normalize(union(r, next))
            for (const rr of u) out.push(rr)
        }
        current = out
    }
    console.log(current, '迭代做并集')

    if (!current.length) {
        selectingForMerge.value = false
        selectedMergeIndices.value = []
        Message.error('合并失败，请重试')
        return
    }
    let mergedPath
    if (current.length > 1) {
        const pts = []
        for (const ring of current) {
            for (const [lng, lat] of ring) pts.push(point([lng, lat]))
        }
        const hull = convex(featureCollection(pts))
        if (hull && hull.geometry && hull.geometry.coordinates && hull.geometry.coordinates[0]) {
            mergedPath = hull.geometry.coordinates[0]
            console.log(mergedPath, '无交集时使用凸包作为合并图形')
        } else {
            current.sort((a, b) => area(b) - area(a))
            console.log(current, '凸包失败，回退为最大面积环')
            mergedPath = current[0]
        }
    } else {
        current.sort((a, b) => area(b) - area(a))
        console.log(current, '仅一个环，取最大面积环')
        mergedPath = current[0]
    }
    // 新多边形名称：以被合并的名称拼接（若拿不到则回退为“合并区域”）
    const newName = selectedMergeIndices.value.map(i => overlays[i].De && overlays[i].De.name ? overlays[i].De.name : (polygonsData.value[i] && polygonsData.value[i].name ? polygonsData.value[i].name : '')).filter(Boolean).join('+') || '合并区域'
    // 从数据源中移除已选中的旧多边形，并追加新的合并结果
    const remain = polygonsData.value.filter((_, idx) => !selectedMergeIndices.value.includes(idx))
    polygonsData.value = [...remain, { name: newName, path: mergedPath }]
    // 先移除旧的覆盖物，再依据新的数据源重建覆盖物集合
    map.remove(overlays)
    overlays = polygonsData.value.map((p, i) => new AMap.Polygon({
        path: p.path,
        fillColor: 'skyblue',
        borderWeight: 1,
        strokeColor: 'red',
        draggable: false,
        extData: { index: i, name: p.name },
        name: p.name
    }))
    map.add(overlays)
    // 覆盖物点击事件重新绑定（支持继续选择/查看）
    overlays.forEach((poly, i) => {
        poly.on('click', () => onPolygonClick(i))
    })
    // 退出“选择合并”模式，定位并选中新生成的多边形
    selectingForMerge.value = false
    const newIndex = polygonsData.value.length - 1
    selectedMergeIndices.value = []
    selectPolygon(newIndex)
    Message.success(`已合并为：${newName}`)
}

// 进入拆分模式：启用 AMap 鼠标绘制工具，让用户在地图上画一条 单直线 或者 折线
// 画线结束后：找到与该线相交的多边形，按 Greiner-Hormann 的 diff 进行“切除细条区域”的拆分，并重建数据与覆盖物
const splitPolygon = () => {
    if (selectingForMerge.value) { Message.warning('请先退出选择合并模式'); return }
    if (selectingForSplit.value) { Message.info('当前已在拆分模式'); return }
    selectingForSplit.value = true
    overlays.forEach(o => o.setOptions({ fillColor: 'skyblue', borderWeight: 1, strokeColor: 'red' }))

    const AMap = window.AMap
    AMap.plugin(['AMap.MouseTool'], () => {
        if (mouseTool) { mouseTool.close(true) }
        mouseTool = new AMap.MouseTool(map)
        // 开启画线模式
        mouseTool.polyline({ strokeColor: 'red', strokeWeight: 4 })
        // 监听一次绘制完成事件
        mouseTool.on('draw', (e) => {
            console.log('绘制完成, 进入了 draw')
            
            // 提取用户绘制的线的坐标点
            const linePts = e.obj.getPath().map(i => [i.getLng(), i.getLat()])

            // 创建 LineString 几何对象
            const ls = lineString(linePts)

            // 计算线的边界框
            const lineBox = bboxOfCoords(linePts)
            const updates = []
            overlays.forEach((poly, i) => {
                const polyPts = poly.getPath().map(p => [p.getLng(), p.getLat()])


                const pb = bboxOfCoords(polyPts)
                // 如果多边形的边界框与线的边界框不相交，则无需处理
                if (!bboxIntersects(pb, lineBox)) return
                console.log('多边形的边界框与线的边界框相交, 开始创建多边形的几何对象')

                // 创建多边形几何对象
                const pf = polygon([[...polyPts, polyPts[0]]])
                console.log(pf, '多边形的几何对象创建成功; -- pf')

                // 如果线与多边形不相交，则无需处理
                if (!booleanIntersects(pf, ls)) return
                // 对线进行缓冲区操作，缓冲区半径为 0.02 公里
                const lb = buffer(ls, 0.02, { units: 'kilometers' })

                // 1. 缓冲区结果必须至少是“一个完整环”
                if (!lb || lb.geometry.type !== 'Polygon' || lb.geometry.coordinates[0].length < 4) {
                    console.warn('缓冲区退化，跳过该多边形')
                    return
                } else {

                    console.log(lb, '缓冲区几何对象创建成功 ; -- lb')
                }

                // 计算多边形与缓冲区的差集，得到拆分后的区域  
                const res=difference(featureCollection([pf, lb]));

                // 1. 差集为空 → 两个面其实没相交，直接跳过
                if (!res || !res.geometry || !res.geometry.coordinates) {
                    console.warn('差集为空，未真正相交，跳过')
                    return
                }
                console.log(res, '差集结果')

                // 如果差集结果为空或无效，则无需处理
                if (!res || !res.geometry || !res.geometry.coordinates) return

                const pieces = []// 拆分后的区域坐标点数组
                if (res.geometry.type === 'Polygon') {
                    pieces.push(res.geometry.coordinates[0])
                } else if (res.geometry.type === 'MultiPolygon') {
                    for (const coords of res.geometry.coordinates) pieces.push(coords[0])
                }
                if (pieces.length >= 2) updates.push({ index: i, pieces })
            })
            if (!updates.length) { Message.warning('未形成有效拆分'); return }
            const nextData = []
            polygonsData.value.forEach((p, idx) => {
                const u = updates.find(v => v.index === idx)
                if (!u) {
                    nextData.push(p)
                } else {
                    for (let k = 0; k < u.pieces.length; k++) {
                        nextData.push({ name: `${p.name}-拆分${k + 1}`, path: u.pieces[k] })
                    }
                }
            })
            polygonsData.value = nextData
            map.remove(overlays)
            overlays = polygonsData.value.map((p, i) => new AMap.Polygon({
                path: p.path,
                fillColor: 'skyblue',
                borderWeight: 1,
                strokeColor: 'red',
                draggable: false,
                extData: { index: i, name: p.name },
                name: p.name
            }))
            map.add(overlays)
            overlays.forEach((poly, i) => { poly.on('click', () => onPolygonClick(i)) })
            selectingForSplit.value = false
            if (mouseTool) { mouseTool.close(true); mouseTool = null }
            if (e.obj && e.obj.setMap) e.obj.setMap(null)
            Message.success('已完成拆分')
        })
        Message.info('已进入拆分模式：请在地图上点击绘制一条线')
    })
}

// 退出拆分模式：关闭鼠标工具，恢复常规交互
const closeSplitPolygon = () => {
    selectingForSplit.value = false
    if (mouseTool) { mouseTool.close(true); mouseTool = null }
    Message.info('已退出拆分模式')
}

/**
 * 计算坐标环的包围盒（经纬度最小/最大值）
 * @param ring 
 */
function bboxOfCoords(ring) {
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity
    for (const [lng, lat] of ring) {
        if (lng < minLng) minLng = lng
        if (lat < minLat) minLat = lat
        if (lng > maxLng) maxLng = lng
        if (lat > maxLat) maxLat = lat
    }
    return { minLng, minLat, maxLng, maxLat }
}

// 判断两个包围盒是否有重叠（用于快速过滤）
function bboxIntersects(a, b) {
    return !(a.maxLng < b.minLng || a.minLng > b.maxLng || a.maxLat < b.minLat || a.minLat > b.maxLat)
}
// 选中指定索引的覆盖物：高亮样式、显示名称与坐标，并创建编辑器监听更新
const selectPolygon = (index) => {
    overlays.forEach((o, j) => {
        if (j === index) {
            o.setOptions({
                fillColor: 'green',
                borderWeight: 2,
                strokeColor: '#006400'
            })
        } else {
            o.setOptions({
                fillColor: 'skyblue',
                borderWeight: 1,
                strokeColor: 'red'
            })
        }
    })
    // 选中的多边形
    const poly = overlays[index]

    selectedIndex.value = index
    // 更新坐标数组
    const pts = poly.getPath()
    // 更新选中的多边形名称（这里使用 AMap 内部属性；若需稳妥可改为 poly.getExtData()）
    selectedName.value = poly.De.name

    path.value = pts.map(i => [i.getLng(), i.getLat()])

    // 地图自适应显示选中的多边形
    map.setFitView([poly])

    if (polyEditor) polyEditor.close()



    AMap.plugin(['AMap.PolyEditor'], () => {
        polyEditor = new AMap.PolyEditor(map, poly)
        // 当编辑器调整、多边形结束编辑、增删节点时，同步右下角坐标展示
        const update = () => {
            const p = poly.getPath()
            path.value = p.map(i => [i.getLng(), i.getLat()])
            polygonsData.value[index].path = p.map(i => [i.getLng(), i.getLat()])

        }
        polyEditor.on('adjust', update)
        polyEditor.on('end', update)
        polyEditor.on('addnode', update)
        polyEditor.on('removenode', update)
        update()
    })
}

// 初始化地图与覆盖物，并设置默认选中与编辑器回调
onMounted(() => {
    const AMap = window.AMap
    map = new AMap.Map('map-container', {
        zoom: 11,
        center: [116.397428, 39.90923],
        viewMode: '2D'
    });

    overlays = polygonsData.value.map((p, i) => new AMap.Polygon({
        path: p.path,
        fillColor: 'skyblue',
        borderWeight: 1,
        strokeColor: 'red',
        draggable: false,
        extData: { index: i, name: p.name },
        name: p.name
    }))

    map.add(overlays)



    overlays.forEach((poly, i) => {
        poly.on('click', () => onPolygonClick(i))
    })

    selectPolygon(selectedIndex.value)
})

// 覆盖物点击逻辑：
// - 在“选择合并”模式下，点击切换被选中状态与样式（橙色高亮）
// - 非合并模式下，点击即选中并展示细节
const onPolygonClick = (i) => {
    if (selectingForMerge.value) {
        const idx = selectedMergeIndices.value.indexOf(i)
        if (idx >= 0) {
            selectedMergeIndices.value.splice(idx, 1)
            overlays[i].setOptions({ fillColor: 'skyblue', borderWeight: 1, strokeColor: 'red' })
        } else {
            selectedMergeIndices.value.push(i)
            overlays[i].setOptions({ fillColor: '#ffa500', borderWeight: 2, strokeColor: '#ff8c00' })
        }
    } else {
        selectPolygon(i)
    }
}
</script>

<style scoped>
#map-container {
    width: 100%;
    height: 80%;
}
</style>
