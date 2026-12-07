// ECharts with only the parts this dashboard draws.
//
// Importing the whole `echarts` package ships every chart type, renderer and
// extension. Naming the modules explicitly lets the bundler drop the rest. The
// module is imported dynamically by PriceChart so the chart code stays out of
// the first paint.

import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])

export default echarts
