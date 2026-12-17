import { CITY_PRESETS } from '../data/defaultBlueprint';
import type { CityPresetId, CustomCityLocation, GeoPoint } from '../types/metro';

export interface CityResolveResult {
  ok: boolean;
  presetId?: CityPresetId;
  customCity?: CustomCityLocation;
  label?: string;
  error?: string;
}

const OFFLINE_CHINESE_CITIES: Array<{
  names: string[];
  center: GeoPoint;
  presetId?: CityPresetId;
}> = [
  { names: ['上海', '上海市'], center: CITY_PRESETS.shanghai.center, presetId: 'shanghai' },
  { names: ['北京', '北京市'], center: CITY_PRESETS.beijing.center, presetId: 'beijing' },
  { names: ['广州', '广州市'], center: CITY_PRESETS.guangzhou.center, presetId: 'guangzhou' },
  { names: ['深圳', '深圳市'], center: CITY_PRESETS.shenzhen.center, presetId: 'shenzhen' },
  { names: ['成都', '成都市'], center: CITY_PRESETS.chengdu.center, presetId: 'chengdu' },
  { names: ['重庆', '重庆市'], center: CITY_PRESETS.chongqing.center, presetId: 'chongqing' },
  { names: ['杭州', '杭州市'], center: CITY_PRESETS.hangzhou.center, presetId: 'hangzhou' },
  { names: ['武汉', '武汉市'], center: CITY_PRESETS.wuhan.center, presetId: 'wuhan' },
  { names: ['南京', '南京市'], center: CITY_PRESETS.nanjing.center, presetId: 'nanjing' },
  { names: ['西安', '西安市'], center: { lat: 34.2655, lng: 108.9539 } },
  { names: ['天津', '天津市'], center: { lat: 39.1256, lng: 117.1902 } },
  { names: ['苏州', '苏州市'], center: { lat: 31.299, lng: 120.5853 } },
  { names: ['郑州', '郑州市'], center: { lat: 34.7466, lng: 113.6254 } },
  { names: ['长沙', '长沙市'], center: { lat: 28.1941, lng: 112.9823 } },
  { names: ['青岛', '青岛市'], center: { lat: 36.0671, lng: 120.3826 } },
  { names: ['沈阳', '沈阳市'], center: { lat: 41.8057, lng: 123.4315 } },
  { names: ['哈尔滨', '哈尔滨市'], center: { lat: 45.8038, lng: 126.5349 } },
  { names: ['长春', '长春市'], center: { lat: 43.8171, lng: 125.3235 } },
  { names: ['大连', '大连市'], center: { lat: 38.914, lng: 121.6147 } },
  { names: ['昆明', '昆明市'], center: { lat: 25.0406, lng: 102.7123 } },
  { names: ['合肥', '合肥市'], center: { lat: 31.8206, lng: 117.2272 } },
  { names: ['福州', '福州市'], center: { lat: 26.0745, lng: 119.2965 } },
  { names: ['厦门', '厦门市'], center: { lat: 24.4798, lng: 118.0894 } },
  { names: ['济南', '济南市'], center: { lat: 36.6512, lng: 117.1201 } },
  { names: ['宁波', '宁波市'], center: { lat: 29.8683, lng: 121.544 } },
  { names: ['无锡', '无锡市'], center: { lat: 31.4912, lng: 120.3119 } },
  { names: ['佛山', '佛山市'], center: { lat: 23.0215, lng: 113.1214 } },
  { names: ['东莞', '东莞市'], center: { lat: 23.0205, lng: 113.7518 } },
  { names: ['南宁', '南宁市'], center: { lat: 22.817, lng: 108.3665 } },
  { names: ['贵阳', '贵阳市'], center: { lat: 26.6477, lng: 106.6302 } },
  { names: ['太原', '太原市'], center: { lat: 37.8706, lng: 112.5489 } },
  { names: ['石家庄', '石家庄市'], center: { lat: 38.0428, lng: 114.5149 } },
  { names: ['南昌', '南昌市'], center: { lat: 28.6829, lng: 115.8582 } },
  { names: ['常州', '常州市'], center: { lat: 31.8112, lng: 119.9741 } },
  { names: ['温州', '温州市'], center: { lat: 27.9938, lng: 120.6994 } },
  { names: ['兰州', '兰州市'], center: { lat: 36.0611, lng: 103.8343 } },
  { names: ['乌鲁木齐', '乌鲁木齐市'], center: { lat: 43.8256, lng: 87.6168 } },
  { names: ['呼和浩特', '呼和浩特市'], center: { lat: 40.8414, lng: 111.7519 } },
  { names: ['海口', '海口市'], center: { lat: 20.044, lng: 110.1999 } },
  { names: ['三亚', '三亚市'], center: { lat: 18.2528, lng: 109.512 } },
  { names: ['珠海', '珠海市'], center: { lat: 22.2707, lng: 113.5767 } },
  { names: ['泉州', '泉州市'], center: { lat: 24.8741, lng: 118.6757 } },
  { names: ['香港'], center: { lat: 22.3193, lng: 114.1694 } },
  { names: ['澳门'], center: { lat: 22.1987, lng: 113.5439 } },
  { names: ['台北', '台北市'], center: { lat: 25.033, lng: 121.5654 } },
  { names: ['高雄', '高雄市'], center: { lat: 22.6273, lng: 120.3014 } },
  { names: ['东京', 'tokyo'], center: { lat: 35.6812, lng: 139.7671 } },
  { names: ['伦敦', 'london'], center: { lat: 51.5074, lng: -0.1278 } },
  { names: ['纽约', 'new york'], center: { lat: 40.7128, lng: -74.006 } },
  { names: ['巴黎', 'paris'], center: { lat: 48.8566, lng: 2.3522 } },
  { names: ['新加坡', 'singapore'], center: { lat: 1.3521, lng: 103.8198 } },
];

export function parseCoordinateQuery(raw: string): GeoPoint | null {
  const cleaned = raw.trim().replace(/，/g, ',').replace(/\s+/g, ' ');
  const match = cleaned.match(
    /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/
  );
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;

  // 智能识别「纬度, 经度」或国内用户习惯的「经度, 纬度」
  if (Math.abs(a) > 90 && Math.abs(a) <= 180 && Math.abs(b) <= 90) {
    return { lat: Number(b.toFixed(5)), lng: Number(a.toFixed(5)) };
  }
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
    return { lat: Number(a.toFixed(5)), lng: Number(b.toFixed(5)) };
  }
  return null;
}

export async function resolveCityOrCoordinates(
  rawInput: string
): Promise<CityResolveResult> {
  const query = rawInput.trim();
  if (!query) {
    return { ok: false, error: '请输入城市名称（如：西安、苏州）或经纬度坐标。' };
  }

  const coords = parseCoordinateQuery(query);
  if (coords) {
    const label = `自定义坐标 (${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)})`;
    return {
      ok: true,
      customCity: { name: label, center: coords },
      label,
    };
  }

  const lowered = query.toLowerCase();
  for (const item of OFFLINE_CHINESE_CITIES) {
    if (
      item.names.some(
        (n) => n.toLowerCase() === lowered || n.toLowerCase().includes(lowered)
      )
    ) {
      if (item.presetId) {
        return {
          ok: true,
          presetId: item.presetId,
          label: CITY_PRESETS[item.presetId].name,
        };
      }
      return {
        ok: true,
        customCity: {
          name: item.names[0],
          center: item.center,
        },
        label: item.names[0],
      };
    }
  }

  // 若本地词库未收录，尝试调用 Nominatim 地理检索（设 3.5 秒超时，屏蔽/离线环境零报错优雅降级）
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=zh-CN&q=${encodeURIComponent(
      query
    )}`;
    const res = await fetch(url, { signal: controller.signal });
    window.clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const first = data[0];
      if (first?.lat && first?.lon) {
        const lat = Number(first.lat);
        const lng = Number(first.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const shortName =
            first.display_name?.split(',')[0]?.trim().slice(0, 14) || query;
          return {
            ok: true,
            customCity: {
              name: shortName,
              center: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) },
            },
            label: shortName,
          };
        }
      }
    }
  } catch {
    // 离线或网络受限环境静默回退错误提示
  }

  return {
    ok: false,
    error: `未在内置城市库定位到「${query}」，可直接输入「纬度, 经度」（例如 34.265, 108.954）自由空降开局。`,
  };
}
