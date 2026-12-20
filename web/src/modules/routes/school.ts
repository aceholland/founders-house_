import { parseOsm } from './graph';
import { mergePin, type Pin, type PinKind } from './pins';
import type { LatLon } from './geo';

// The fictional school from the walkthrough. Feed the real route solver,
// but keep its coordinates out of navigation and persistent reports.
export const schoolMap=()=>parseOsm(`<osm version="0.6">
<node id="1" lat="12.9000" lon="77.6000"><tag k="name" v="Garden gate"/></node>
<node id="2" lat="12.9014" lon="77.6016"><tag k="name" v="School"/></node>
<node id="3" lat="12.9014" lon="77.6000"/>
<node id="4" lat="12.9014" lon="77.6008"/>
<node id="5" lat="12.9000" lon="77.6016"/>
<node id="6" lat="12.9000" lon="77.6008"/>
<node id="7" lat="12.9007" lon="77.6008"/>
<node id="8" lat="12.9007" lon="77.6000"/>
<node id="9" lat="12.9007" lon="77.6016"/>
<way id="77"><nd ref="1"/><nd ref="8"/><nd ref="3"/><nd ref="4"/><nd ref="2"/>
<tag k="highway" v="footway"/><tag k="width" v="2"/><tag k="surface" v="asphalt"/></way>
<way id="78"><nd ref="1"/><nd ref="6"/><nd ref="5"/><nd ref="9"/><nd ref="2"/>
<tag k="highway" v="footway"/><tag k="width" v="2"/><tag k="surface" v="paving_stones"/></way>
<way id="79"><nd ref="6"/><nd ref="7"/><nd ref="4"/>
<tag k="highway" v="steps"/></way>
<way id="80"><nd ref="8"/><nd ref="7"/><nd ref="9"/>
<tag k="highway" v="footway"/><tag k="width" v="2"/><tag k="surface" v="asphalt"/></way>
</osm>`);

export function rehearsalReport(pins:Pin[],kind:PinKind,at:LatLon,now=Date.now()){
  return mergePin(pins,{lat:at.lat,lon:at.lon,kind,created:now,lastConfirmed:now,
    confirmations:['practice'],source:'manual'});
}
