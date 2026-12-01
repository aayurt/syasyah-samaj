const React=require("react");
const Component=(props)=>{
  return <div className="test">{props.children}</div>;
};
const App=()=>{
  const msg="hello";
  const f=(a)=><div className="info">{a}</div>;
  return <>{
    //this line was shifted - came AFTER return's open tag in my sandbox
    f(msg)
  }</>;
};
