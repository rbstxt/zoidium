"use strict";

module.exports = {
  transformPoint: (...args) => ZoidiumPluginApis.fields.transformPoint(...args),
  viewPlanePoint: (...args) => ZoidiumPluginApis.fields.viewPlanePoint(...args),
  localDelta: (...args) => ZoidiumPluginApis.fields.localDelta(...args),
  localViewAxis: (...args) => ZoidiumPluginApis.fields.localViewAxis(...args),
  screenAngle: (...args) => ZoidiumPluginApis.fields.screenAngle(...args),
  rotateField: (...args) => ZoidiumPluginApis.fields.rotateField(...args),
  resizeField: (...args) => ZoidiumPluginApis.fields.resizeField(...args),
};
